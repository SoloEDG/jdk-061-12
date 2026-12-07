import { useLayoutEffect, useRef } from 'react'
import type { MouseEvent } from 'react'
import { pixelsToCanvas } from '../../../shared/canvas'
import type { Capture, Composite, Point } from '../../../shared/lab'
import type { PlannedPoint } from '../../focus'

const dotColors = ['#ff9d83', '#8fd3ff', '#b8f09d', '#f2d57e', '#d6a6f0', '#ffb3d1']

export function PreviewPane({ frame, image, mode, show, pending, pickActive, points, activePointId, conflictIds,
  onPick, onSelectPoint }: {
  frame: Capture
  image: Composite | null
  mode: 'refocus' | 'original'
  show: (mode: 'refocus' | 'original') => void
  pending: boolean
  pickActive: boolean
  points: readonly PlannedPoint[]
  activePointId: string | null
  conflictIds: ReadonlySet<string>
  onPick: (point: Point, mode: 'refocus' | 'original') => void
  onSelectPoint: (id: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const shown = mode === 'original' ? frame : image
  useLayoutEffect(() => {
    if (canvas.current && shown) pixelsToCanvas(canvas.current, shown.pixels, shown.width, shown.height)
  }, [shown])

  function focusAt(event: MouseEvent<HTMLCanvasElement>) {
    if (!pickActive || !shown || (mode === 'refocus' && pending)) return
    const rect = event.currentTarget.getBoundingClientRect()
    onPick({
      x: Math.max(0, Math.min(frame.width - 1, (event.clientX - rect.left) * frame.width / rect.width)),
      y: Math.max(0, Math.min(frame.height - 1, (event.clientY - rect.top) * frame.height / rect.height)),
    }, mode)
  }

  return <section className="panel preview">
    <div className="preview-heading">
      <div className="preview-name"><span className="signal" aria-hidden="true" /><h2>景深预览</h2></div>
      <div className="mode-switch" aria-label="预览方式">
        <button aria-pressed={mode === 'refocus'} onClick={() => show('refocus')}>重聚焦</button>
        <button aria-pressed={mode === 'original'} onClick={() => show('original')}>当前原照</button>
      </div>
    </div>
    <div className={pickActive ? 'picture picking' : 'picture'} style={{ aspectRatio: frame.width + '/' + frame.height }}>
      <canvas aria-label={mode === 'original' ? '所选原照' : '按当前视角和焦平面重建的照片'} data-mode={mode}
        ref={canvas} hidden={!shown} onClick={focusAt} />
      {points.map((point, index) => {
        const conflict = conflictIds.has(point.id)
        const active = point.id === activePointId
        return <button key={point.id} type="button"
          className={`target-mark d${index % dotColors.length} ${active ? 'active' : ''} ${conflict ? 'conflict' : ''}`}
          style={{
            left: (point.analysis.at.x / frame.width) * 100 + '%',
            top: (point.analysis.at.y / frame.height) * 100 + '%',
            ['--dot' as string]: dotColors[index % dotColors.length],
          }}
          aria-label={`对焦点 ${index + 1}${conflict ? '，存在冲突，点击核对' : ''}`}
          onClick={() => onSelectPoint(point.id)}>
          <span className="mark-index">{index + 1}</span>
          {conflict && <span className="mark-warning" aria-hidden="true">!</span>}
        </button>
      })}
      {!shown && <aside>正在重建画面</aside>}
    </div>
    <div className="preview-foot">
      <span aria-live="polite">{mode === 'original' ? `正在查看 ${frame.title}` : pending ? '正在更新预览…' : '当前画面'}</span>
      {image && <span>{image.sources} 路光线 · {Math.round(image.coverage * 100)}% 覆盖</span>}
    </div>
  </section>
}
