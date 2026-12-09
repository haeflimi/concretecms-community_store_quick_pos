import { listenForBadges } from './badgeReader'
import type { CateringOrder, CateringOverview, Person, RegisterConfig } from './types'
import { ApiError, post, uuid } from './util'

export interface CateringState extends CateringOverview {
  loaded: boolean
  busy: boolean
  /** order IDs ticked for the next status change */
  selected: number[]
  message: { type: 'success' | 'danger' | 'info'; text: string } | null
  /** how the delivery list is laid out: one row per order, or the orders under each dish */
  groupBy: CateringGroupBy
  /** the crew adds an order by hand: the form, null = closed */
  add: CateringAddForm | null
}

export interface CateringAddForm {
  query: string
  results: (Person & { email: string })[]
  person: Person | null
  pID: number
  qty: number
}

export type CateringGroupBy = 'order' | 'dish'

/** a block of the delivery list: all orders (name empty), or the orders that contain one dish with its total */
export interface CateringGroup {
  name: string
  qty: number
  /** qty: how many of the dish the order has (0 in the list by order) */
  rows: { order: CateringOrder; qty: number }[]
}

const GROUP_KEY = 'quickPosCateringGroupBy'
const storedGroupBy = (): CateringGroupBy => {
  try {
    return window.localStorage.getItem(GROUP_KEY) === 'dish' ? 'dish' : 'order'
  } catch {
    return 'order'
  }
}

/**
 * The register's "Catering" view, independent of the UI framework: the delivery list of a catering slot and the bulk
 * change of the orders' status. Pass Vue's reactive() as makeReactive.
 */
export function createCateringDesk(config: RegisterConfig, makeReactive: <T extends object>(o: T) => T = (o) => o) {
  const L = config.labels
  const state = makeReactive<CateringState>({ loaded: false, busy: false, selected: [], message: null, groupBy: storedGroupBy(), add: null, products: [], slots: [], slotID: 0, orders: [], totals: [], flow: [] })

  const call = (action: string, data: Record<string, string | number> = {}) =>
    post<CateringOverview & { changed?: number }>(`${config.api}/${action}`, { bID: config.bID, ccm_token: config.token, ...data }, L.networkError)

  const apply = (data: CateringOverview) => {
    Object.assign(state, { slots: data.slots, slotID: data.slotID, orders: data.orders, totals: data.totals, flow: data.flow, products: data.products ?? [], loaded: true })
    if (state.add && !state.products.some((p) => p.id === state.add?.pID)) state.add.pID = state.products[0]?.id ?? 0
    state.selected = state.selected.filter((id) => data.orders.some((o) => o.oID === id))
  }

  async function run(work: () => Promise<void>): Promise<void> {
    if (state.busy) return
    state.busy = true
    try {
      await work()
    } catch (error) {
      state.message = { type: 'danger', text: error instanceof ApiError ? error.message : L.networkError }
    } finally {
      state.busy = false
    }
  }

  /** load (or reload) a slot; 0 = the next delivery */
  const load = (slotID = state.slotID) =>
    run(async () => {
      if (slotID !== state.slotID) state.selected = []
      apply(await call('catering', { slotID }))
    })

  const statusName = (id: string): string => state.flow.find((s) => s.id === id)?.name ?? id

  /** set the status of the given orders (default: the ticked ones) */
  const setStatus = (status: string, oIDs: number[] = state.selected) =>
    run(async () => {
      if (!oIDs.length) return
      const data = await call('catering_status', { slotID: state.slotID, status, orders: JSON.stringify(oIDs) })
      apply(data)
      state.selected = []
      state.message = { type: 'success', text: `${data.changed ?? 0} → ${statusName(status)}` }
    })

  const toggle = (oID: number) => {
    state.selected = state.selected.includes(oID) ? state.selected.filter((id) => id !== oID) : [...state.selected, oID]
  }
  /** tick every order of the list (or none, when all are ticked); only those of one status when given */
  const toggleAll = (status?: string) => {
    const ids = state.orders.filter((o) => !status || o.status === status).map((o) => o.oID)
    state.selected = ids.every((id) => state.selected.includes(id)) ? [] : ids
  }
  /** the status the ticked orders move to with "next": the lowest next step among them */
  const nextForSelection = (): string | null => {
    const steps = state.orders.filter((o) => state.selected.includes(o.oID)).map((o) => o.next).filter((s): s is string => !!s)
    const order = state.flow.map((s) => s.id)
    return steps.sort((a, b) => order.indexOf(a) - order.indexOf(b))[0] ?? null
  }

  const setGroupBy = (groupBy: CateringGroupBy) => {
    state.groupBy = groupBy
    try {
      window.localStorage.setItem(GROUP_KEY, groupBy)
    } catch {
      // remembered for this visit only
    }
  }
  /**
   * The delivery list in blocks. By dish an order shows under each of its dishes; its status and its tick stay
   * those of the whole order.
   */
  const groups = (): CateringGroup[] => {
    if (state.groupBy !== 'dish') {
      return state.orders.length ? [{ name: '', qty: 0, rows: state.orders.map((order) => ({ order, qty: 0 })) }] : []
    }
    const dishes = new Map<string, CateringGroup>()
    for (const order of state.orders) {
      for (const item of order.items) {
        const dish = dishes.get(item.name) ?? { name: item.name, qty: 0, rows: [] }
        dishes.set(item.name, dish)
        dish.qty += item.qty
        const row = dish.rows.find((r) => r.order.oID === order.oID)
        if (row) row.qty += item.qty
        else dish.rows.push({ order, qty: item.qty })
      }
    }
    return [...dishes.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  // ---------- orders by hand ----------

  let addNonce = uuid()
  let searchTimer: number | undefined

  const openAdd = () => {
    addNonce = uuid()
    state.add = { query: '', results: [], person: null, pID: state.products[0]?.id ?? 0, qty: 1 }
  }
  const closeAdd = () => {
    state.add = null
  }
  /** name search for the person, like the sale view */
  const searchPerson = (query: string) => {
    const form = state.add
    if (!form) return
    form.query = query
    window.clearTimeout(searchTimer)
    if (query.trim().length < 2) {
      form.results = []
      return
    }
    searchTimer = window.setTimeout(() => {
      post<{ results: (Person & { email: string })[] }>(`${config.api}/search`, { bID: config.bID, ccm_token: config.token, q: query.trim() }, L.networkError)
        .then((data) => {
          if (state.add === form && form.query === query) form.results = data.results
        })
        .catch(() => undefined)
    }, 250)
  }
  const pickPerson = (person: Person | null) => {
    if (!state.add) return
    Object.assign(state.add, { person, query: '', results: [] })
  }
  /** a badge scanned while the form is open chooses the person */
  const scanned = (tag: string) =>
    run(async () => {
      if (!state.add) return
      const data = await post<{ customer: Person }>(`${config.api}/customer`, { bID: config.bID, ccm_token: config.token, tag }, L.networkError)
      pickPerson({ uID: data.customer.uID, name: data.customer.name, avatar: data.customer.avatar })
    })
  /** the most of the chosen dish one order takes */
  const addMax = (): number => state.products.find((p) => p.id === state.add?.pID)?.max || 99
  const setAddQty = (qty: number) => {
    if (state.add) state.add.qty = Math.max(1, Math.min(addMax(), Math.round(qty) || 1))
  }
  const addOrder = () =>
    run(async () => {
      const form = state.add
      if (!form || !form.person || !form.pID) return
      const data = await post<CateringOverview & { message: string }>(
        `${config.api}/catering_add`,
        { bID: config.bID, ccm_token: config.token, slotID: state.slotID, uID: form.person.uID, pID: form.pID, qty: form.qty, nonce: addNonce },
        L.networkError,
      )
      apply(data)
      state.message = { type: 'success', text: data.message }
      // ready for the next person, the dish stays
      addNonce = uuid()
      Object.assign(form, { person: null, query: '', results: [], qty: 1 })
    })
  const cancelOrder = (oID: number) =>
    run(async () => {
      const data = await post<CateringOverview & { message: string }>(`${config.api}/catering_cancel`, { bID: config.bID, ccm_token: config.token, slotID: state.slotID, oID }, L.networkError)
      apply(data)
      state.message = { type: 'success', text: data.message }
    })
  /** listens to the badge reader while the view is shown; returns the stop function */
  const start = (): (() => void) => listenForBadges((tag) => void scanned(tag), { inFields: false })

  return {
    state, load, setStatus, toggle, toggleAll, statusName, nextForSelection, setGroupBy, groups,
    openAdd, closeAdd, searchPerson, pickPerson, addMax, setAddQty, addOrder, cancelOrder, start,
  }
}

export type CateringDesk = ReturnType<typeof createCateringDesk>
