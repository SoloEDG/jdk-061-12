import { useEffect, useMemo, useRef, useState } from 'react'
import { home, nearestCamera, viewPosition } from '../features/array'
import { defaultPlane, focusPlane, analyzeFocus, buildPlan, confirmedPlane } from '../features/focus'
import type { FitMode, FocusPlan, PlannedPoint } from '../features/focus'
import type { FocusPointAnalysis } from '../features/focus'
import { loadFiles, loadStudy } from '../features/photos'
import { checkedAperture, defaultAperture, useComposite } from '../features/preview'
import type { CaptureSet, Point } from '../shared/lab'

export type ViewMode = 'refocus' | 'original'
const MAX_POINTS = 8

let pointSerial = 0

export function useLab() {
  const [collection, setCollection] = useState<CaptureSet | null>(null)
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState('')
  const [view, setView] = useState(home)
  const [plane, setPlane] = useState(defaultPlane)
  const [aperture, setAperture] = useState(defaultAperture)
  const [mode, setMode] = useState<ViewMode>('refocus')
  const [points, setPoints] = useState<PlannedPoint[]>([])
  const [activePointId, setActivePointId] = useState<string | null>(null)
  const [pickActive, setPickActive] = useState(false)
  const [fitMode, setFitMode] = useState<FitMode>('whole')
  const [manualOverride, setManualOverride] = useState(false)
  const requestId = useRef(0)

  const plan: FocusPlan | null = useMemo(() => buildPlan(points), [points])
  const activePoint = points.find(item => item.id === activePointId) ?? null
  const derivedPlane = useMemo(
    () => (plan && !manualOverride ? confirmedPlane(plan, fitMode, activePointId) : plane),
    [plan, manualOverride, fitMode, activePointId, plane])
  const optics = useMemo(() => ({ view, plane: derivedPlane, aperture }), [view, derivedPlane, aperture])
  const composite = useComposite(collection, optics)
  const selected = collection ? nearestCamera(collection.views, optics.view) : null

  function resetWorkspace() {
    setView(home)
    setPlane(defaultPlane)
    setAperture(defaultAperture)
    setMode('refocus')
    setPoints([])
    setActivePointId(null)
    setPickActive(false)
    setFitMode('whole')
    setManualOverride(false)
  }

  function fetchSet(task: () => Promise<CaptureSet>) {
    const id = ++requestId.current
    setBusy(true)
    setProblem('')
    void task().then(set => {
      if (id !== requestId.current) return
      setCollection(set)
      resetWorkspace()
    }).catch((err: unknown) => {
      if (id === requestId.current) setProblem(err instanceof Error ? err.message : '读取照片失败')
    }).finally(() => {
      if (id === requestId.current) setBusy(false)
    })
  }

  useEffect(() => {
    fetchSet(loadStudy)
    return () => { requestId.current++ }
  }, [])

  function move(next: Point) {
    const snapped = viewPosition(next)
    setView(current => current.x === snapped.x && current.y === snapped.y ? current : snapped)
  }

  function chooseFrame(id: string) {
    const frame = collection?.views.find(item => item.id === id)
    if (frame) move(frame.camera)
  }

  function manualFocus(next: number) {
    setPlane(focusPlane(next))
    setManualOverride(true)
  }

  function chooseFocus(point: Point, source: ViewMode) {
    if (!collection || !selected) return
    const analysis: FocusPointAnalysis = analyzeFocus(
      collection, selected, point, source === 'original' ? selected.camera : view)
    const id = `pick-${++pointSerial}`
    setPoints(current => (current.length >= MAX_POINTS ? current : [...current, { id, analysis }]))
    setActivePointId(id)
    setManualOverride(false)
  }

  function removePoint(id: string) {
    const next = points.filter(item => item.id !== id)
    setPoints(next)
    setActivePointId(active => active === id ? (next[0]?.id ?? null) : active)
  }

  function clearPoints() {
    setPoints([])
    setActivePointId(null)
    setManualOverride(false)
  }

  function selectPoint(id: string) {
    setActivePointId(id)
  }

  function changeFitMode(next: FitMode) {
    setFitMode(next)
    setManualOverride(false)
  }

  function reconfirm() {
    if (!plan) return
    setPlane(confirmedPlane(plan, fitMode, activePointId))
    setManualOverride(false)
  }

  return {
    collection, busy, problem, optics, mode, points, plan, activePoint, activePointId, pickActive, fitMode,
    manualOverride, composite, selected, derivedPlane,
    load: (files: File[]) => fetchSet(() => loadFiles(files)),
    study: () => fetchSet(loadStudy),
    move, chooseFrame, manualFocus, chooseFocus, setMode,
    adjustAperture: (next: number) => setAperture(checkedAperture(next)),
    togglePick: () => setPickActive(value => !value),
    removePoint, clearPoints, selectPoint, changeFitMode, reconfirm,
  }
}
