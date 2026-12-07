import type { Capture, CaptureSet, DepthRange, Point } from '../../../shared/lab'
import { focusPlane, planeRange } from '../model/plane'

const patch = [-4, -2, 0, 2, 4]
const TEXTURE_SCALE = 0.03
const RANGE_TOLERANCE = 0.06
const ALTERNATE_GAP = 4
const ALTERNATE_MARGIN = 0.82
const CONFIDENCE_THRESHOLD = 0.12

/** 单个相机视角在某个焦面对该点的匹配证据。 */
export type ViewEvidence = Readonly<{
  camera: Point
  frameId: string
  error: number
  blocked: boolean
  bestPlane: number
}>

/** 画面选焦得到的一个点，附深度范围、清晰像素邻域与多角度支持。 */
export type FocusPointAnalysis = Readonly<{
  at: Point
  plane: number
  confidence: number
  texture: number
  range: DepthRange
  neighborhoodPx: number
  alternate: { plane: number; cost: number } | null
  curve: readonly Readonly<{ plane: number; cost: number }>[]
  views: readonly ViewEvidence[]
}>

function luma(frame: Capture, x: number, y: number) {
  const col = Math.round(x)
  const row = Math.round(y)
  if (col < 0 || row < 0 || col >= frame.width || row >= frame.height) return undefined
  const i = (row * frame.width + col) * 4
  const p = frame.pixels
  if (p[i + 3] < 128) return undefined
  return (p[i] * 0.21 + p[i + 1] * 0.72 + p[i + 2] * 0.07) / 255
}

/** 单路相机在给定视差下，与锚点画面的块匹配成本；块被遮挡时返回 null。 */
function viewCost(anchor: Capture, frame: Capture, at: Point, view: Point, plane: number) {
  const dx = (view.x - anchor.camera.x) * plane
  const dy = (view.y - anchor.camera.y) * plane
  const ex = (view.x - frame.camera.x) * plane
  const ey = (view.y - frame.camera.y) * plane
  let count = 0
  let sum = 0
  let square = 0
  let error = 0
  let missing = 0
  for (const y of patch) for (const x of patch) {
    const left = luma(anchor, at.x + dx + x, at.y + dy + y)
    const right = luma(frame, at.x + ex + x, at.y + ey + y)
    if (left === undefined || right === undefined) {
      missing++
      continue
    }
    count++
    sum += left
    square += left * left
    error += Math.abs(left - right)
  }
  if (count < 16) return null
  return {
    error: error / count,
    texture: Math.sqrt(Math.max(0, square / count - (sum / count) ** 2)),
    blocked: missing / (patch.length * patch.length) >= 0.3,
  }
}

function supportThreshold(minCost: number) {
  return Math.min(0.16, Math.max(0.035, minCost + RANGE_TOLERANCE))
}

/** 扩展出围绕最佳焦面、成本仍在容差内的连续可支持深度范围。 */
function supportWindow(curve: readonly { plane: number; cost: number }[], bestIndex: number): DepthRange {
  const limit = supportThreshold(curve[bestIndex].cost)
  let lo = bestIndex
  let hi = bestIndex
  while (lo > 0 && curve[lo - 1].cost <= limit) lo--
  while (hi < curve.length - 1 && curve[hi + 1].cost <= limit) hi++
  return { min: focusPlane(curve[lo].plane), max: focusPlane(curve[hi].plane) }
}

/**
 * 分析画面上一点：扫描全部焦面，汇总 9 路相机证据，
 * 返回可支持深度范围、备选深度（多模态/遮挡时的另一平面）与最小清晰像素邻域。
 */
export function analyzeFocus(set: CaptureSet, anchor: Capture, at: Point, view: Point): FocusPointAnalysis {
  const curve: { plane: number; cost: number; texture: number }[] = []
  const viewTable: Record<string, { error: number; blocked: boolean }[]> = {}
  for (let plane = planeRange.min; plane <= planeRange.max; plane++) {
    const entries: { error: number; texture: number; blocked: boolean; frameId: string }[] = []
    for (const frame of set.views) {
      if (frame === anchor) continue
      const cost = viewCost(anchor, frame, at, view, plane)
      if (!cost) continue
      entries.push({ ...cost, frameId: frame.id })
      ;(viewTable[frame.id] ??= []).push({ error: cost.error, blocked: cost.blocked })
    }
    if (entries.length < 5) continue
    const ordered = [...entries].sort((a, b) => a.error - b.error)
    const supported = ordered.slice(0, Math.ceil(ordered.length * 0.75))
    const cost = supported.reduce((sum, item) => sum + item.error, 0) / supported.length
    curve.push({ plane, cost, texture: supported[0].texture })
  }

  if (!curve.length) {
    return {
      at, plane: 0, confidence: 0, texture: 0,
      range: { min: 0, max: 0 }, neighborhoodPx: 2, alternate: null, curve: [],
      views: set.views.map(frame => ({
        camera: frame.camera, frameId: frame.id, error: 1, blocked: true, bestPlane: 0,
      })),
    }
  }

  let bestIndex = 0
  curve.forEach((entry, index) => { if (entry.cost < curve[bestIndex].cost) bestIndex = index })
  const best = curve[bestIndex]
  const range = supportWindow(curve, bestIndex)

  // 与最佳焦面拉开距离的另一个局部谷底：代表遮挡/重复纹样下的另一实际平面。
  let alternate: FocusPointAnalysis['alternate'] = null
  for (let i = 1; i < curve.length - 1; i++) {
    if (Math.abs(curve[i].plane - best.plane) < ALTERNATE_GAP) continue
    if (curve[i].cost > curve[i - 1].cost || curve[i].cost > curve[i + 1].cost) continue
    if (curve[i].cost > best.cost / Math.max(0.01, ALTERNATE_MARGIN)) continue
    if (!alternate || curve[i].cost < alternate.cost) {
      alternate = { plane: focusPlane(curve[i].plane), cost: curve[i].cost }
    }
  }

  const alternative = curve.find(candidate => Math.abs(candidate.plane - best.plane) >= ALTERNATE_GAP)
  const confidence = alternative
    ? Math.min(1, best.texture / TEXTURE_SCALE) * Math.max(0, 1 - best.cost / Math.max(0.01, alternative.cost))
    : 0

  const views: ViewEvidence[] = set.views.map(frame => {
    if (frame === anchor) {
      return { camera: frame.camera, frameId: frame.id, error: 0, blocked: false, bestPlane: best.plane }
    }
    const rows = viewTable[frame.id] ?? []
    let bestRow: { error: number; blocked: boolean } | null = null
    let bestAt = best.plane
    rows.forEach((row, index) => {
      if (!bestRow || row.error < bestRow.error) {
        bestRow = row
        bestAt = planeRange.min + index
      }
    })
    const row = bestRow ?? { error: 1, blocked: true }
    return { camera: frame.camera, frameId: frame.id, error: row.error, blocked: row.blocked, bestPlane: bestAt }
  })

  // 前景遮挡的典型特征：该视角即便在自身最佳焦面，匹配误差仍显著高于其余视角的中位水平。
  const peerErrors = views.filter(item => item.frameId !== anchor.id && isFinite(item.error))
    .map(item => item.error).sort((a, b) => a - b)
  const medianError = peerErrors.length
    ? (peerErrors.length % 2 ? peerErrors[Math.floor(peerErrors.length / 2)]
      : (peerErrors[peerErrors.length / 2 - 1] + peerErrors[peerErrors.length / 2]) / 2)
    : 0
  const markedViews = views.map(item => item.frameId === anchor.id ? item : {
    ...item,
    blocked: item.blocked || (item.error > Math.max(0.06, medianError * 1.6) &&
      item.error > supportThreshold(best.cost)),
  })
  const blockedViews = markedViews.filter(item => item.blocked).length
  const depthStability = Math.max(1, range.max - range.min + 1)
  // 纹理越弱、遮挡视角越多、深度越不稳，需要更大的清晰像素邻域才能保证文字可辨。
  const neighborhoodPx = Math.round(Math.min(10, Math.max(2,
    2 + (1 - Math.min(1, best.texture / TEXTURE_SCALE)) * 3 + blockedViews * 0.8 + depthStability * 0.35)))

  return {
    at,
    plane: focusPlane(best.plane),
    confidence,
    texture: best.texture,
    range,
    neighborhoodPx,
    alternate,
    curve: curve.map(({ plane, cost }) => ({ plane, cost })),
    views: markedViews,
  }
}

export const focusConfidenceThreshold = CONFIDENCE_THRESHOLD
