import { useEffect, useLayoutEffect, useRef } from 'react'
import type { CaptureSet } from '../../../shared/lab'
import type { FocusPointAnalysis } from '../lib/analyze'
import type { PlannedPoint } from '../lib/plan'

const PATCH_HALF = 34

function patchUrl(collection: CaptureSet, frameId: string, at: { x: number; y: number }, radius: number) {
  const frame = collection.views.find(view => view.id === frameId)
  if (!frame) return ''
  const size = radius * 2
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const context = canvas.getContext('2d')
  if (!context) return ''
  const sx = Math.max(0, Math.min(frame.width - size, Math.round(at.x) - radius))
  const sy = Math.max(0, Math.min(frame.height - size, Math.round(at.y) - radius))
  const region = new Uint8ClampedArray(size * size * 4)
  for (let row = 0; row < size; row++) {
    const srcStart = ((sy + row) * frame.width + sx) * 4
    region.set(frame.pixels.subarray(srcStart, srcStart + size * 4), row * size * 4)
  }
  context.putImageData(new ImageData(region, size, size), 0, 0)
  context.strokeStyle = '#ff9d83'
  context.lineWidth = 2
  context.strokeRect(1, 1, size - 2, size - 2)
  context.strokeStyle = '#fff4ee'
  context.beginPath()
  context.arc(Math.round(at.x) - sx, Math.round(at.y) - sy, Math.max(3, radius * 0.28), 0, Math.PI * 2)
  context.stroke()
  return canvas.toDataURL('image/jpeg', 0.82)
}

function CostCurve({ analysis }: { analysis: FocusPointAnalysis }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas || !analysis.curve.length) return
    const width = 260
    const height = 84
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return
    const costs = analysis.curve.map(entry => entry.cost)
    const maxCost = Math.max(...costs) * 1.05 || 1
    const minPlane = analysis.curve[0].plane
    const span = analysis.curve[analysis.curve.length - 1].plane - minPlane || 1
    const x = (plane: number) => ((plane - minPlane) / span) * (width - 12) + 6
    const y = (cost: number) => height - 8 - (cost / maxCost) * (height - 18)
    context.clearRect(0, 0, width, height)
    context.strokeStyle = '#5b4c66'
    context.lineWidth = 1
    context.beginPath()
    analysis.curve.forEach((entry, index) => {
      const px = x(entry.plane)
      const py = y(entry.cost)
      if (index === 0) context.moveTo(px, py)
      else context.lineTo(px, py)
    })
    context.stroke()
    const mark = (plane: number, color: string) => {
      context.fillStyle = color
      context.beginPath()
      context.arc(x(plane), y(analysis.curve.reduce((best, entry) =>
        Math.abs(entry.plane - plane) < Math.abs(best.plane - plane) ? entry : best).cost), 3.5, 0, Math.PI * 2)
      context.fill()
    }
    mark(analysis.plane, '#ff9d83')
    if (analysis.alternate) mark(analysis.alternate.plane, '#8fd3ff')
    context.fillStyle = '#bab0c4'
    context.font = '10px monospace'
    context.fillText(String(minPlane), 4, height - 1)
    context.fillText(String(minPlane + span), width - 22, height - 1)
  }, [analysis])
  return <canvas ref={ref} className="cost-curve" aria-label="各焦面匹配成本曲线" />
}

export function ConflictInspector({ collection, point, onClose }: {
  collection: CaptureSet
  point: PlannedPoint | null
  onClose: () => void
}) {
  useEffect(() => {
    if (!point) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [point, onClose])

  if (!point) return null
  const { analysis, id } = point
  const index = id.split('-').pop()

  return <div className="inspector-backdrop" role="dialog" aria-modal="true" aria-label="冲突核对" onClick={onClose}>
    <div className="inspector" onClick={event => event.stopPropagation()}>
      <div className="inspector-head">
        <div>
          <h2>对焦点 {Number(index)} · 多角度核对</h2>
          <p>坐标 ({Math.round(analysis.at.x)}, {Math.round(analysis.at.y)}) · 清晰邻域 {analysis.neighborhoodPx}px · 支持度 {Math.round(analysis.confidence * 100)}%</p>
        </div>
        <button type="button" className="quiet" onClick={onClose}>关闭</button>
      </div>

      <div className="inspector-grid">
        <div className="view-grid">
          {collection.views.map(frame => {
            const evidence = analysis.views.find(view => view.frameId === frame.id)
            return <figure key={frame.id} className={evidence?.blocked ? 'view-tile blocked' : 'view-tile'}>
              <img src={patchUrl(collection, frame.id, analysis.at, PATCH_HALF)} alt={`相机 ${frame.camera.x},${frame.camera.y} 局部原照`} />
              <figcaption>
                <span>{frame.camera.x},{frame.camera.y}</span>
                {evidence?.blocked ? <em className="blocked-tag">遮挡</em>
                  : <em>误差 {evidence ? evidence.error.toFixed(3) : '—'}</em>}
              </figcaption>
            </figure>
          })}
        </div>

        <div className="inspector-side">
          <div className="depth-box">
            <h3>可支持深度范围</h3>
            <p className="big-range">{analysis.range.min.toFixed(2)} – {analysis.range.max.toFixed(2)} <em>px/格</em></p>
            <p className="depth-line"><span className="swatch primary" /> 主深度 <strong>{analysis.plane.toFixed(2)}</strong></p>
            {analysis.alternate
              ? <p className="depth-line"><span className="swatch alt" /> 备选深度 <strong>{analysis.alternate.plane.toFixed(2)}</strong>（另一实际平面）</p>
              : <p className="depth-line muted">未检测到可信的第二深度假设</p>}
          </div>
          <div className="curve-box">
            <h3>焦面匹配成本</h3>
            <CostCurve analysis={analysis} />
            <p className="curve-legend"><span className="swatch primary" /> 主深度　<span className="swatch alt" /> 备选深度</p>
          </div>
          <div className="support-box">
            <h3>支持视角</h3>
            <p>{analysis.views.filter(view => !view.blocked).length}/9 路未被遮挡，
              最佳深度集中于 {medianPlane(analysis)} 附近。</p>
          </div>
        </div>
      </div>
    </div>
  </div>
}

function medianPlane(analysis: FocusPointAnalysis) {
  const planes = analysis.views.filter(view => !view.blocked).map(view => view.bestPlane)
  const ordered = [...planes].sort((a, b) => a - b)
  const mid = Math.floor(ordered.length / 2)
  return (ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2).toFixed(1)
}
