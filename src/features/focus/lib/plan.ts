import type { DepthRange, Point } from '../../../shared/lab'
import { focusPlane } from '../model/plane'
import { focusConfidenceThreshold } from './analyze'
import type { FocusPointAnalysis } from './analyze'

/** 单个焦面内能容忍的最大深度残差（px / 格）。 */
export const depthTolerance = 2

export type FitMode = 'segment' | 'whole'

export type PlannedPoint = Readonly<{ id: string; analysis: FocusPointAnalysis }>

export type SurfaceFit = Readonly<{
  label: string
  a: number
  b: number
  c: number
  rms: number
  maxResidual: number
  withinTolerance: number
  crossPlane: boolean
  usedAlternateId: string | null
}>

export type SegmentFit = Readonly<{
  pointIds: readonly string[]
  plane: number
  range: DepthRange | null
  sharp: number
}>

export type ConflictKind = 'cross-plane' | 'occluded' | 'range' | 'weak'

export type FocusConflict = Readonly<{
  pointId: string
  kind: ConflictKind
  message: string
}>

export type FocusPlan = Readonly<{
  pointCount: number
  commonRange: DepthRange | null
  feasible: boolean
  wholePlane: number
  wholeSurface: SurfaceFit | null
  candidates: readonly SurfaceFit[]
  segments: readonly SegmentFit[]
  conflicts: readonly FocusConflict[]
}>

type Sample = Readonly<{ at: Point; depth: number }>

function median(values: readonly number[]) {
  const ordered = [...values].sort((a, b) => a - b)
  const mid = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2
}

function intersectRanges(ranges: readonly DepthRange[]): DepthRange | null {
  if (!ranges.length) return null
  const min = Math.max(...ranges.map(range => range.min))
  const max = Math.min(...ranges.map(range => range.max))
  return min <= max ? { min, max } : null
}

function overlaps(a: DepthRange, b: DepthRange) {
  return Math.max(a.min, b.min) <= Math.min(a.max, b.max)
}

/** 最小二乘拟合 depth = a·x + b·y + c；退化时退化为常数深度平面。 */
function fitSurface(samples: readonly Sample[]): Pick<SurfaceFit, 'a' | 'b' | 'c'> {
  const n = samples.length
  if (n === 1) return { a: 0, b: 0, c: samples[0].depth }
  let sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0
  for (const { at, depth } of samples) {
    sx += at.x; sy += at.y; sz += depth
    sxx += at.x * at.x; syy += at.y * at.y; sxy += at.x * at.y
    sxz += at.x * depth; syz += at.y * depth
  }
  const m = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]]
  const rhs = [sxz, syz, sz]
  for (let col = 0; col < 3; col++) {
    let pivot = col
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row
    }
    ;[m[col], m[pivot]] = [m[pivot], m[col]]
    ;[rhs[col], rhs[pivot]] = [rhs[pivot], rhs[col]]
    if (Math.abs(m[col][col]) < 1e-9) return { a: 0, b: 0, c: sz / n }
    for (let row = 0; row < 3; row++) {
      if (row === col) continue
      const factor = m[row][col] / m[col][col]
      for (let k = col; k < 3; k++) m[row][k] -= factor * m[col][k]
      rhs[row] -= factor * rhs[col]
    }
  }
  return { a: rhs[0] / m[0][0], b: rhs[1] / m[1][1], c: rhs[2] / m[2][2] }
}

function evaluateSurface(points: readonly PlannedPoint[], samples: readonly Sample[], base: Pick<SurfaceFit, 'a' | 'b' | 'c'>,
  label: string, usedAlternateId: string | null): SurfaceFit {
  let sumSq = 0
  let maxResidual = 0
  let withinTolerance = 0
  let crossPlane = false
  points.forEach((point, index) => {
    const { at } = point.analysis
    const predicted = base.a * at.x + base.b * at.y + base.c
    const residual = Math.abs(samples[index].depth - predicted)
    sumSq += residual * residual
    maxResidual = Math.max(maxResidual, residual)
    if (residual <= depthTolerance) withinTolerance++
    const alternate = point.analysis.alternate
    const blockedCount = point.analysis.views.filter(view => view.blocked).length
    if (residual > depthTolerance && (
      (alternate && Math.abs(alternate.plane - predicted) <= depthTolerance) ||
      blockedCount > 0)) {
      // 残差超差且该点有备选深度可贴合斜面、或其证据被前景遮挡：斜面在此跨到了另一实际平面。
      crossPlane = true
    }
  })
  return {
    label, ...base,
    rms: Math.sqrt(sumSq / samples.length),
    maxResidual, withinTolerance, crossPlane, usedAlternateId,
  }
}

/** 主深度 + 各多模态点的备选深度，构造候选斜面并标记跨到另一实际平面者。 */
function buildCandidates(points: readonly PlannedPoint[]): SurfaceFit[] {
  const primary = points.map(point => ({ at: point.analysis.at, depth: point.analysis.plane }))
  const candidates: SurfaceFit[] = [
    evaluateSurface(points, primary, fitSurface(primary), '候选斜面 A · 主深度', null),
  ]
  let letter = 66 // B
  for (const point of points) {
    const alternate = point.analysis.alternate
    if (!alternate) continue
    const samples = points.map(item => ({
      at: item.analysis.at,
      depth: item.id === point.id ? alternate.plane : item.analysis.plane,
    }))
    const fit = evaluateSurface(points, samples, fitSurface(samples), `候选斜面 ${String.fromCharCode(letter)} · 备选深度`, point.id)
    letter++
    // 仅保留带来实质变化（残差更小或改变跨平面判定）的候选，避免重复。
    if (fit.rms < candidates[0].rms - 0.25 || fit.crossPlane !== candidates[0].crossPlane) candidates.push(fit)
  }
  return candidates.sort((a, b) => Number(a.crossPlane) - Number(b.crossPlane) || a.rms - b.rms)
}

/** 按可支持深度范围把点分成可各自清晰的若干页段。 */
function buildSegments(points: readonly PlannedPoint[]): SegmentFit[] {
  const ordered = [...points].sort((a, b) => a.analysis.plane - b.analysis.plane)
  const groups: PlannedPoint[][] = []
  for (const point of ordered) {
    const range = point.analysis.range
    const host = groups.find(group => {
      const groupRange = intersectRanges(group.map(item => item.analysis.range))
      return groupRange !== null && overlaps(groupRange, range) &&
        Math.abs(median(group.map(item => item.analysis.plane)) - point.analysis.plane) <= depthTolerance
    })
    if (host) host.push(point)
    else groups.push([point])
  }
  return groups.map(group => {
    const plane = focusPlane(median(group.map(item => item.analysis.plane)))
    const range = intersectRanges(group.map(item => item.analysis.range))
    return {
      pointIds: group.map(item => item.id),
      plane,
      range,
      sharp: group.filter(item => plane >= item.analysis.range.min && plane <= item.analysis.range.max).length,
    }
  })
}

function buildConflicts(points: readonly PlannedPoint[], commonRange: DepthRange | null, wholeSurface: SurfaceFit | null): FocusConflict[] {
  const conflicts: FocusConflict[] = []
  for (const point of points) {
    const { analysis, id } = point
    const others = points.filter(item => item.id !== id).map(item => item.analysis.range)
    const othersRange = intersectRanges(others)
    const blocked = analysis.views.filter(view => view.blocked).length
    const residual = wholeSurface
      ? Math.abs(analysis.plane - (wholeSurface.a * analysis.at.x + wholeSurface.b * analysis.at.y + wholeSurface.c))
      : 0
    const outsideCommon = commonRange === null ||
      analysis.range.max < commonRange.min || analysis.range.min > commonRange.max

    if (analysis.alternate && residual > depthTolerance) {
      conflicts.push({
        pointId: id, kind: 'cross-plane',
        message: `遮挡一侧的主深度把斜面带到另一实际平面（残差 ${residual.toFixed(1)}）；备选深度 ${analysis.alternate.plane} 更贴合，可在原照与多角支持中核对。`,
      })
    } else if (blocked > 0 && residual > depthTolerance) {
      conflicts.push({
        pointId: id, kind: 'cross-plane',
        message: `该点有 ${blocked} 路视角被前景遮挡，与整页斜面残差 ${residual.toFixed(1)} 超出容差；斜面在此跨到另一实际平面，请核对原照后改点。`,
      })
    } else if (blocked > 0) {
      conflicts.push({
        pointId: id, kind: 'occluded',
        message: `${blocked} 路视角在此点被前景遮挡，深度仅由其余视角支持，建议核对原照。`,
      })
    } else if (othersRange && (analysis.range.max < othersRange.min || analysis.range.min > othersRange.max)) {
      conflicts.push({
        pointId: id, kind: 'range',
        message: `该点可支持深度 ${analysis.range.min}–${analysis.range.max} 与其余点不相交，单焦面下必须牺牲其一。`,
      })
    } else if (outsideCommon) {
      conflicts.push({
        pointId: id, kind: 'range',
        message: '该点落在共同清晰范围之外，整页合焦时只能保持可接受的轻微虚化。',
      })
    } else if (analysis.confidence < focusConfidenceThreshold) {
      conflicts.push({
        pointId: id, kind: 'weak',
        message: `照片支持度 ${Math.round(analysis.confidence * 100)}% 偏低，建议改点到纹理更明确的邻近字形。`,
      })
    }
  }
  return conflicts
}

export function buildPlan(points: readonly PlannedPoint[]): FocusPlan | null {
  if (!points.length) return null
  const commonRange = intersectRanges(points.map(point => point.analysis.range))
  const candidates = buildCandidates(points)
  const wholeSurface = candidates[0]
  const segments = buildSegments(points)
  const wholePlane = focusPlane(median(points.map(point => point.analysis.plane)))
  return {
    pointCount: points.length,
    commonRange,
    feasible: commonRange !== null,
    wholePlane,
    wholeSurface,
    candidates,
    segments,
    conflicts: buildConflicts(points, commonRange, wholeSurface),
  }
}

/** 预览与下载实际使用的单一焦面：整页取中位深度，分段取含指定点的页段，缺省取最大页段。 */
export function confirmedPlane(plan: FocusPlan, mode: FitMode, activePointId: string | null) {
  if (mode === 'whole' || plan.segments.length <= 1) return plan.wholePlane
  const active = plan.segments.find(segment => segment.pointIds.includes(activePointId ?? ''))
  const chosen = active ?? plan.segments.reduce((largest, segment) =>
    segment.pointIds.length > largest.pointIds.length ? segment : largest)
  return chosen.plane
}
