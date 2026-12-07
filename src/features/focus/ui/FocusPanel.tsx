import { planeRange, presets } from '../model/plane'

export function FocusPanel({ plane, pickActive, hasPoints, manualOverride, setPlane, toggle }: {
  plane: number
  pickActive: boolean
  hasPoints: boolean
  manualOverride: boolean
  setPlane: (value: number) => void
  toggle: () => void
}) {
  return <section className="panel control focus-panel">
    <div className="panel-heading"><h2>焦平面</h2><output className="readout">{plane.toFixed(2)} <span>px / 格</span></output></div>
    <label className="visually-hidden" htmlFor="plane">焦平面深度</label>
    <input id="plane" type="range" min={planeRange.min} max={planeRange.max} step="0.25" value={plane}
      onChange={event => setPlane(event.currentTarget.valueAsNumber)} />
    <div className="presets">{presets.map(preset => <button type="button" key={preset.name}
      aria-pressed={plane === preset.value} onClick={() => setPlane(preset.value)}>{preset.name}</button>)}</div>
    <button className="focus-toggle" type="button" aria-pressed={pickActive} onClick={toggle}><span aria-hidden="true">⊕</span> {pickActive ? '关闭画面选焦' : '在画面选焦'}</button>
    <p role="status">{pickActive
      ? `点选书页与书脊上的文字（最多 ${8} 个对焦点）。`
      : manualOverride
        ? '滑杆已手动覆盖规划焦面，可在景深规划里重新确认。'
        : hasPoints
          ? '焦面由景深规划确认，滑杆仍可随时手动调整。'
          : '也可用方向键精细调整焦平面。'}</p>
  </section>
}
