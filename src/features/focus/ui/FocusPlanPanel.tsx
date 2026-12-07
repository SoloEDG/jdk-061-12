import type { DepthRange } from '../../../shared/lab'
import type { FitMode, FocusPlan, PlannedPoint } from '../lib/plan'
import { depthTolerance } from '../lib/plan'

function RangeText({ range }: { range: DepthRange | null }) {
  if (!range) return <span className="range-text empty">无交集</span>
  return <span className="range-text">{range.min.toFixed(2)} – {range.max.toFixed(2)} <em>px/格</em></span>
}

function PointChips({ points, activePointId, select, remove }: {
  points: readonly PlannedPoint[]
  activePointId: string | null
  select: (id: string) => void
  remove: (id: string) => void
}) {
  return <ul className="point-list">
    {points.map((point, index) => {
      const { analysis, id } = point
      const weak = analysis.confidence < 0.12
      return <li key={id} className={id === activePointId ? 'point active' : 'point'}>
        <button type="button" className="point-line" onClick={() => select(id)}>
          <span className={`dot d${index % 6}`} aria-hidden="true" />
          <span className="point-meta">
            <strong>对焦点 {index + 1}</strong>
            <em>{analysis.range.min.toFixed(1)}–{analysis.range.max.toFixed(1)} · 邻域 {analysis.neighborhoodPx}px · {Math.round(analysis.confidence * 100)}%</em>
          </span>
          {weak && <span className="flag">证据弱</span>}
          {analysis.alternate && <span className="flag alt">备选深度</span>}
        </button>
        <button type="button" className="point-remove" aria-label={`删除对焦点 ${index + 1}`} onClick={() => remove(id)}>×</button>
      </li>
    })}
  </ul>
}

export function FocusPlanPanel({ points, plan, fitMode, activePointId, manualOverride,
  select, remove, clear, changeMode, inspectConflict, reconfirm }: {
  points: readonly PlannedPoint[]
  plan: FocusPlan | null
  fitMode: FitMode
  activePointId: string | null
  manualOverride: boolean
  select: (id: string) => void
  remove: (id: string) => void
  clear: () => void
  changeMode: (mode: FitMode) => void
  inspectConflict: (id: string) => void
  reconfirm: () => void
}) {
  if (!plan) {
    return <section className="panel control plan-panel">
      <div className="panel-heading"><h2>景深规划</h2></div>
      <p className="empty-hint">开启「在画面选焦」，分别点出斜摆书页与书脊两侧的文字，系统会给出各点深度范围与合焦方案。</p>
    </section>
  }

  const conflictPointIds = new Set(plan.conflicts.map(conflict => conflict.pointId))

  return <section className="panel control plan-panel">
    <div className="panel-heading">
      <h2>景深规划</h2>
      <button type="button" className="quiet" onClick={clear}>清空</button>
    </div>

    <div className={plan.feasible ? 'verdict ok' : 'verdict warn'}>
      <strong>{plan.feasible ? '存在共同清晰范围' : '无单一焦面可同时满足'}</strong>
      <span>{plan.feasible
        ? '范围内所有对焦点都保持清晰：'
        : '各点深度区间不相交，下面列出必须牺牲的位置：'} <RangeText range={plan.commonRange} /></span>
    </div>

    <PointChips points={points} activePointId={activePointId} select={select} remove={remove} />

    <div className="fit-switch" role="group" aria-label="拟合方式">
      <button type="button" aria-pressed={fitMode === 'segment'} onClick={() => changeMode('segment')}>分段拟合</button>
      <button type="button" aria-pressed={fitMode === 'whole'} onClick={() => changeMode('whole')}>整页勉强拟合</button>
    </div>

    {fitMode === 'segment' ? <div className="fit-body">
      <p className="fit-summary">按可支持深度把 {plan.pointCount} 个点分成 {plan.segments.length} 段，每段各自清晰：</p>
      <ul className="segment-list">
        {plan.segments.map((segment, index) => <li key={index} className="segment">
          <span className="segment-index">页段 {index + 1}</span>
          <span className="segment-detail">焦面 {segment.plane.toFixed(2)} · {segment.pointIds.length} 点 · {segment.sharp}/{segment.pointIds.length} 清晰
            {segment.range && <em>（{segment.range.min.toFixed(1)}–{segment.range.max.toFixed(1)}）</em>}</span>
        </li>)}
      </ul>
      {plan.segments.length > 1 && <p className="sacrifice-note">分段后各段分别合焦；单张输出只能确认其中一段，其余段按景深虚化。</p>}
    </div> : <div className="fit-body">
      <p className="fit-summary">用一个全局焦面勉强覆盖整页（容差 ±{depthTolerance}）：</p>
      <dl className="whole-stats">
        <div><dt>确认焦面</dt><dd>{plan.wholePlane.toFixed(2)}</dd></div>
        <div><dt>斜面 RMS 残差</dt><dd>{plan.wholeSurface?.rms.toFixed(2) ?? '—'}</dd></div>
        <div><dt>容差内点数</dt><dd>{plan.wholeSurface ? `${plan.wholeSurface.withinTolerance}/${plan.pointCount}` : '—'}</dd></div>
      </dl>
      <ul className="candidate-list">
        {plan.candidates.map(candidate => <li key={candidate.label}
          className={candidate.crossPlane ? 'candidate cross' : 'candidate'}>
          <strong>{candidate.label}{candidate.crossPlane && <span className="flag cross-flag">跨到另一平面</span>}</strong>
          <em>d = {candidate.a.toFixed(3)}x {candidate.b >= 0 ? '+' : '−'} {Math.abs(candidate.b).toFixed(3)}y + {candidate.c.toFixed(2)} · RMS {candidate.rms.toFixed(2)} · 最大残差 {candidate.maxResidual.toFixed(2)}</em>
        </li>)}
      </ul>
    </div>}

    {plan.conflicts.length > 0 && <div className="conflict-block">
      <h3>需核对的冲突（{plan.conflicts.length}）</h3>
      <ul className="conflict-list">
        {plan.conflicts.map(conflict => {
          const index = points.findIndex(item => item.id === conflict.pointId)
          return <li key={conflict.pointId}>
            <button type="button" className="conflict-line" onClick={() => inspectConflict(conflict.pointId)}>
              <span className={`dot d${index % 6}`} aria-hidden="true" />
              <span><strong>对焦点 {index + 1} · {kindLabel(conflict.kind)}</strong><em>{conflict.message}</em></span>
            </button>
          </li>
        })}
      </ul>
      <p className="inspect-hint">点冲突可对照原照与 9 路相机支持核对。</p>
    </div>}

    {manualOverride && <div className="reconfirm-bar">
      <p>滑杆已偏离规划焦面，预览与下载当前使用手动值。</p>
      <button type="button" className="reconfirm" onClick={reconfirm}>重新确认规划焦面</button>
    </div>}
    {conflictPointIds.size > 0 && !manualOverride && <p className="applied-note">改点后预览与下载自动使用重新确认的焦面。</p>}
  </section>
}

function kindLabel(kind: string) {
  switch (kind) {
    case 'cross-plane': return '跨平面遮挡'
    case 'occluded': return '前景遮挡'
    case 'range': return '深度不相交'
    default: return '证据不足'
  }
}
