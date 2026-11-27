import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, fullName, initials, lifespan, type ChildCard, type Household, type HouseNode } from './api'
import { LockIcon } from './ui'

// A classic top-down family tree. Generations go downwards:
//   head → his wives (one per house) → each wife's children, and any wives she married in (dashed).
// A son who heads his own homestead can be opened in place, so the tree keeps growing.

const NODE_W = 168
const NODE_H = 96
const H_GAP = 20
const V_GAP = 64
const ROW = NODE_H + V_GAP

type Edge = 'root' | 'marriage' | 'sponsor' | 'child'

interface TNode {
  key: string
  kind: 'head' | 'wife' | 'child'
  edge: Edge
  name: string
  personId: string
  meta: string
  house?: HouseNode
  /** True for houses that belong to the household this page is about (they can be selected). */
  local: boolean
  ended?: boolean
  w2w?: boolean
  restricted?: boolean
  placeholder?: boolean
  householdId?: string | null
  expanded?: boolean
  loading?: boolean
  children: TNode[]
  // filled in by layout
  w: number
  cx: number
  y: number
}

type Expanded = Record<string, Household | 'loading'>

function wifeNode(h: HouseNode, edge: Edge, local: boolean, expanded: Expanded): TNode {
  const ended = h.status === 'ended'
  const status = ended ? 'Ended' : h.status === 'widowed' ? 'Widowed' : ''
  return {
    key: 'w' + h.id,
    kind: 'wife',
    edge,
    name: h.wife.is_placeholder ? 'Unknown' : fullName(h.wife),
    personId: h.wife.id,
    meta: [`House ${h.label}`, status].filter(Boolean).join(' · '),
    house: h,
    local,
    ended,
    w2w: edge === 'sponsor',
    placeholder: h.wife.is_placeholder,
    children: [
      ...h.houses.map((sub) => wifeNode(sub, 'sponsor', local, expanded)),
      ...h.children.map((c) => childNode(c, expanded)),
    ],
    w: 0, cx: 0, y: 0,
  }
}

function childNode(c: ChildCard, expanded: Expanded): TNode {
  const own = c.heads_household_id ? expanded[c.heads_household_id] : undefined
  const open = !!own && own !== 'loading'
  return {
    key: 'c' + c.id,
    kind: open ? 'head' : 'child',
    edge: 'child',
    name: fullName(c),
    personId: c.id,
    meta: lifespan({ birth_year: c.birth_year, death_year: null, is_deceased: c.is_deceased }),
    local: false,
    restricted: c.has_restricted_parent,
    householdId: c.heads_household_id,
    expanded: open,
    loading: own === 'loading',
    children: open ? (own as Household).houses.map((h) => wifeNode(h, 'marriage', false, expanded)) : [],
    w: 0, cx: 0, y: 0,
  }
}

function headNode(hh: Household, expanded: Expanded): TNode {
  return {
    key: 'h' + hh.head.id,
    kind: 'head',
    edge: 'root',
    name: fullName(hh.head),
    personId: hh.head.id,
    meta: lifespan(hh.head) || 'Head of household',
    local: true,
    children: hh.houses.map((h) => wifeNode(h, 'marriage', true, expanded)),
    w: 0, cx: 0, y: 0,
  }
}

/** Simple tidy layout: each node sits centred over the combined width of its children. */
function layout(root: TNode) {
  const measure = (n: TNode): number => {
    const kids = n.children.reduce((s, c) => s + measure(c), 0) + H_GAP * Math.max(0, n.children.length - 1)
    n.w = Math.max(NODE_W, kids)
    return n.w
  }
  let depth = 0
  const place = (n: TNode, left: number, d: number) => {
    depth = Math.max(depth, d)
    n.y = d * ROW
    if (!n.children.length) {
      n.cx = left + n.w / 2
      return
    }
    const span = n.children.reduce((s, c) => s + c.w, 0) + H_GAP * (n.children.length - 1)
    let x = left + (n.w - span) / 2
    for (const c of n.children) {
      place(c, x, d + 1)
      x += c.w + H_GAP
    }
    n.cx = (n.children[0].cx + n.children[n.children.length - 1].cx) / 2
  }
  measure(root)
  place(root, 0, 0)
  const all: TNode[] = []
  const walk = (n: TNode) => { all.push(n); n.children.forEach(walk) }
  walk(root)
  return { nodes: all, width: root.w, height: depth * ROW + NODE_H }
}

const edgeStyle: Record<Exclude<Edge, 'root'>, { stroke: string; dash?: string; offset: number }> = {
  marriage: { stroke: 'var(--line)', offset: 0 },
  sponsor: { stroke: 'var(--w2w)', dash: '6 5', offset: -10 },
  child: { stroke: 'var(--secondary)', offset: 10 },
}

export function FamilyTree({ household, treeId, selectedId, headSelected, onSelectHead, onSelectHouse }: {
  household: Household
  treeId: string
  selectedId?: string
  headSelected: boolean
  onSelectHead: () => void
  onSelectHouse: (houseId: string) => void
}) {
  const [expanded, setExpanded] = useState<Expanded>({})
  const [scale, setScale] = useState(1)
  const scroller = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

  const open = (householdId: string) => {
    setExpanded((e) => ({ ...e, [householdId]: 'loading' }))
    api<Household>('GET', `/households/${householdId}`)
      .then((h) => setExpanded((e) => ({ ...e, [householdId]: h })))
      .catch(() => setExpanded((e) => { const n = { ...e }; delete n[householdId]; return n }))
  }
  const close = (householdId: string) => setExpanded((e) => { const n = { ...e }; delete n[householdId]; return n })

  // Open the sons' own homesteads one generation down, so the first view already looks like a tree.
  useEffect(() => {
    setExpanded({})
    const ids = flatHouses(household.houses).flatMap((h) => h.children.map((c) => c.heads_household_id)).filter(Boolean) as string[]
    ids.forEach(open)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [household])

  const { nodes, width, height } = useMemo(() => layout(headNode(household, expanded)), [household, expanded])

  // Keep the head of household centred while sons' homesteads load in, until the viewer moves the tree themselves.
  const touched = useRef(false)
  useEffect(() => { touched.current = false }, [household.id])
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || touched.current) return
    el.scrollLeft = Math.max(0, nodes[0].cx * scale - el.clientWidth / 2)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [household.id, width])

  const zoom = (f: number) => { touched.current = true; setScale((s) => Math.min(1.5, Math.max(0.35, Math.round(s * f * 100) / 100))) }
  const fit = () => {
    const el = scroller.current
    if (!el) return
    touched.current = true
    setScale(Math.min(1, Math.max(0.35, (el.clientWidth - 32) / width)))
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.ft-node, .ft-toggle, .ft-zoom')) return
    const el = scroller.current!
    touched.current = true
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
    el.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const el = scroller.current!
    el.scrollLeft = d.left - (e.clientX - d.x)
    el.scrollTop = d.top - (e.clientY - d.y)
  }
  const onPointerUp = () => { drag.current = null }

  const pad = 16
  const byKey = new Map(nodes.map((n) => [n.key, n]))

  return (
    <div className="ft-frame">
      <div className="ft-zoom" role="group" aria-label="Zoom">
        <button className="btn" aria-label="Zoom out" onClick={() => zoom(1 / 1.2)}>−</button>
        <span className="small muted" style={{ minWidth: 44, textAlign: 'center' }}>{Math.round(scale * 100)}%</span>
        <button className="btn" aria-label="Zoom in" onClick={() => zoom(1.2)}>+</button>
        <button className="btn" onClick={fit}>Fit</button>
      </div>
      <div ref={scroller} className="ft-scroll" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <div style={{ width: (width + pad * 2) * scale, height: (height + pad * 2) * scale, position: 'relative' }}>
          <div className="ft-canvas" style={{ width: width + pad * 2, height: height + pad * 2, transform: `scale(${scale})` }}>
            <svg width={width + pad * 2} height={height + pad * 2} aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
              <g transform={`translate(${pad},${pad})`}>
                {nodes.flatMap((p) =>
                  p.children.map((c) => {
                    const s = edgeStyle[c.edge as Exclude<Edge, 'root'>]
                    const mid = p.y + NODE_H + V_GAP / 2 + s.offset
                    return (
                      <path key={p.key + c.key} d={`M ${p.cx} ${p.y + NODE_H} V ${mid} H ${c.cx} V ${c.y}`}
                        fill="none" stroke={s.stroke} strokeWidth={2} strokeDasharray={s.dash} />
                    )
                  }),
                )}
              </g>
            </svg>
            {nodes.map((n) => {
              const style = { left: pad + n.cx - NODE_W / 2, top: pad + n.y }
              const cls = ['ft-node', n.kind, n.w2w ? 'w2w' : '', n.ended ? 'ended' : '',
                (n.kind === 'head' && n.local && headSelected) || (n.house && n.local && n.house.id === selectedId) ? 'selected' : ''].join(' ')
              const body = (
                <>
                  <span className={'ft-avatar' + (n.kind === 'head' ? ' on-dark' : '')}>{n.placeholder ? '?' : initials(n.name)}</span>
                  <span className="ft-name">{n.name}</span>
                  <span className="ft-meta">
                    {n.restricted && <LockIcon label="Biological father restricted" />}
                    {n.meta || ' '}
                  </span>
                </>
              )
              // Head and wives of this household select into the side panel; everyone else opens their profile.
              const node = n.local && n.kind === 'head' ? (
                <button key={n.key} className={cls} style={style} onClick={onSelectHead}>{body}</button>
              ) : n.local && n.house ? (
                <button key={n.key} className={cls} style={style} onClick={() => onSelectHouse(n.house!.id)}>{body}</button>
              ) : (
                <Link key={n.key} className={cls} style={style} to={`/t/${treeId}/p/${n.personId}`}>{body}</Link>
              )
              const toggle = n.householdId ? (
                <button key={n.key + 't'} className="ft-toggle" style={{ left: pad + n.cx - 16, top: pad + n.y + NODE_H - 14 }}
                  aria-label={n.expanded ? `Hide ${n.name}'s homestead` : `Show ${n.name}'s homestead`} aria-expanded={!!n.expanded}
                  disabled={n.loading} onClick={() => (n.expanded ? close(n.householdId!) : open(n.householdId!))}>
                  {n.loading ? '…' : n.expanded ? '−' : '+'}
                </button>
              ) : null
              return [node, toggle]
            })}
          </div>
        </div>
      </div>
      {byKey.size > 1 ? null : <p className="muted small" style={{ padding: '0 16px 16px' }}>No marriages recorded yet. Use “Record marriage” to add his first wife.</p>}
    </div>
  )
}

function flatHouses(houses: HouseNode[]): HouseNode[] {
  return houses.flatMap((h) => [h, ...flatHouses(h.houses)])
}

