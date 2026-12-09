<script setup lang="ts">
// Register › Catering, Bootstrap markup: the delivery list of a slot and the bulk status change. Logic: core/catering.ts.
import { computed, onBeforeUnmount, onMounted, reactive } from 'vue'
import { createCateringDesk, fill, formatMoney, type RegisterConfig } from '../core'

const props = defineProps<{ config: RegisterConfig }>()
const desk = createCateringDesk(props.config, reactive as <T extends object>(o: T) => T)
const s = desk.state
const L = props.config.labels
const qty = (q: number) => String(Number(q.toFixed(2)))

const print = () => window.print()
const slot = computed(() => s.slots.find((x) => x.id === s.slotID) ?? null)
const cancel = (oID: number, name: string) => {
  if (window.confirm(fill(L.cancelOrderConfirm, name))) desk.cancelOrder(oID)
}

let stop: (() => void) | undefined
onMounted(() => {
  stop = desk.start()
  desk.load(0)
})
onBeforeUnmount(() => stop?.())
</script>

<template>
  <div class="qpos-catering">
    <div class="d-flex flex-wrap gap-2 mb-3">
      <button v-for="slot in s.slots" :key="slot.id" type="button" class="btn" :class="slot.id === s.slotID ? 'btn-primary' : 'btn-outline-primary d-print-none'" @click="desk.load(slot.id)">
        {{ slot.title }} <small class="opacity-75">· {{ slot.when }}</small>
        <span class="badge text-bg-light ms-1">{{ slot.total }}</span>
      </button>
      <button type="button" class="btn btn-outline-primary ms-auto d-print-none" :disabled="!s.slotID" @click="s.add ? desk.closeAdd() : desk.openAdd()">{{ L.addOrder }}</button>
      <button type="button" class="btn btn-outline-secondary d-print-none" :disabled="!s.orders.length" @click="print()">{{ L.print }}</button>
      <button type="button" class="btn btn-outline-secondary d-print-none" :disabled="s.busy" @click="desk.load()">{{ L.reload }}</button>
    </div>
    <div v-if="s.message" class="alert py-2" :class="'alert-' + s.message.type">{{ s.message.text }}</div>

    <div v-if="s.add" class="card mb-3 d-print-none">
      <div class="card-header d-flex align-items-center">
        <strong class="me-auto">{{ fill(L.addOrderFor, slot ? slot.title : '') }}</strong>
        <button type="button" class="btn-close" :aria-label="L.close" @click="desk.closeAdd()"></button>
      </div>
      <div class="card-body">
        <p v-if="slot && !slot.open" class="small text-muted">{{ L.addOrderLate }}</p>
        <p v-if="!s.products.length" class="text-muted mb-0">{{ L.addOrderNoProducts }}</p>
        <form v-else class="row g-3 align-items-end" @submit.prevent="desk.addOrder()">
          <div class="col-md-4 position-relative">
            <label class="form-label">{{ L.addOrderPerson }}</label>
            <div v-if="s.add.person" class="d-flex align-items-center gap-2">
              <strong class="me-auto">{{ s.add.person.name }}</strong>
              <button type="button" class="btn btn-sm btn-outline-secondary" @click="desk.pickPerson(null)">{{ L.change }}</button>
            </div>
            <template v-else>
              <input type="search" class="form-control" :placeholder="L.searchPlaceholder" :value="s.add.query" @input="desk.searchPerson(($event.target as HTMLInputElement).value)" />
              <div v-if="s.add.results.length" class="list-group position-absolute start-0 end-0 mx-2 shadow" style="z-index: 5">
                <button v-for="r in s.add.results" :key="r.uID" type="button" class="list-group-item list-group-item-action" @click="desk.pickPerson({ uID: r.uID, name: r.name, avatar: null })">
                  <strong>{{ r.name }}</strong> <small class="text-muted">{{ r.email }}</small>
                </button>
              </div>
            </template>
          </div>
          <div class="col-md-4">
            <label class="form-label">{{ L.addOrderDish }}</label>
            <select v-model.number="s.add.pID" class="form-select" @change="desk.setAddQty(s.add.qty)">
              <option v-for="p in s.products" :key="p.id" :value="p.id">{{ p.name }} · {{ formatMoney(p.price, config.money) }}</option>
            </select>
          </div>
          <div class="col-md-2">
            <label class="form-label">{{ L.addOrderQty }}</label>
            <input type="number" class="form-control" min="1" :max="desk.addMax()" step="1" :value="s.add.qty" @change="desk.setAddQty(Number(($event.target as HTMLInputElement).value))" />
          </div>
          <div class="col-md-2">
            <button type="submit" class="btn btn-primary w-100" :disabled="s.busy || !s.add.person || !s.add.pID">{{ L.addOrderSubmit }}</button>
          </div>
        </form>
      </div>
    </div>

    <div class="row g-3">
      <div class="col-lg-8">
        <div class="card">
          <div class="card-header d-flex flex-wrap align-items-center gap-2">
            <strong>{{ L.orders }}</strong>
            <div class="btn-group btn-group-sm me-auto d-print-none">
              <button type="button" class="btn" :class="s.groupBy === 'order' ? 'btn-secondary' : 'btn-outline-secondary'" :aria-pressed="s.groupBy === 'order'" @click="desk.setGroupBy('order')">{{ L.byOrder }}</button>
              <button type="button" class="btn" :class="s.groupBy === 'dish' ? 'btn-secondary' : 'btn-outline-secondary'" :aria-pressed="s.groupBy === 'dish'" @click="desk.setGroupBy('dish')">{{ L.byDish }}</button>
            </div>
            <button type="button" class="btn btn-sm btn-outline-secondary d-print-none" @click="desk.toggleAll()">{{ L.selectAll }}</button>
            <button v-for="st in s.flow" :key="st.id" type="button" class="btn btn-sm btn-outline-secondary d-print-none" @click="desk.toggleAll(st.id)">{{ fill(L.selectStatus, st.name) }}</button>
          </div>
          <ul class="list-group list-group-flush">
            <template v-for="g in desk.groups()" :key="g.name">
              <li v-if="g.name" class="list-group-item list-group-item-secondary d-flex justify-content-between fw-bold"><span>{{ g.name }}</span><span>{{ qty(g.qty) }}</span></li>
              <li v-for="{ order: o, qty: n } in g.rows" :key="o.oID" class="list-group-item d-flex align-items-start gap-2" :class="{ 'list-group-item-primary': s.selected.includes(o.oID) }">
                <input class="form-check-input mt-1" type="checkbox" :checked="s.selected.includes(o.oID)" @change="desk.toggle(o.oID)" />
                <div class="me-auto" role="button" @click="desk.toggle(o.oID)">
                  <div class="fw-bold"><template v-if="g.name">{{ qty(n) }}× </template>{{ o.name }}<small v-if="o.seat" class="text-muted fw-normal"> · {{ fill(L.seat, o.seat) }}</small></div>
                  <div v-if="!g.name" class="small">{{ o.items.map((i) => qty(i.qty) + '× ' + i.name).join(', ') }}</div>
                </div>
                <span v-if="!o.paid" class="badge text-bg-warning">{{ L.unpaid }}</span>
                <span class="badge text-bg-secondary">{{ desk.statusName(o.status) }}</span>
                <button v-if="o.next" type="button" class="btn btn-sm btn-outline-primary d-print-none" :disabled="s.busy" @click="desk.setStatus(o.next, [o.oID])">→ {{ desk.statusName(o.next) }}</button>
                <button type="button" class="btn btn-sm btn-outline-danger d-print-none" :disabled="s.busy" :title="L.cancelOrder" :aria-label="L.cancelOrder" @click="cancel(o.oID, o.name)">&times;</button>
              </li>
            </template>
            <li v-if="s.loaded && !s.orders.length" class="list-group-item text-muted">{{ L.cateringEmpty }}</li>
          </ul>
          <div class="card-footer d-flex flex-wrap align-items-center gap-2 d-print-none">
            <span class="small text-muted me-auto">{{ fill(L.selected, s.selected.length) }}</span>
            <button v-if="desk.nextForSelection()" type="button" class="btn btn-primary" :disabled="s.busy || !s.selected.length" @click="desk.setStatus(desk.nextForSelection() as string)">
              {{ fill(L.nextStatus, desk.statusName(desk.nextForSelection() as string)) }}
            </button>
            <div class="btn-group">
              <button v-for="st in s.flow" :key="st.id" type="button" class="btn btn-outline-secondary" :disabled="s.busy || !s.selected.length" :title="L.setStatusTo" @click="desk.setStatus(st.id)">{{ st.name }}</button>
            </div>
          </div>
        </div>
      </div>
      <div class="col-lg-4">
        <div class="card">
          <div class="card-header"><strong>{{ L.kitchen }}</strong></div>
          <ul class="list-group list-group-flush">
            <li v-for="t in s.totals" :key="t.name" class="list-group-item d-flex gap-2"><strong>{{ qty(t.qty) }}×</strong><span>{{ t.name }}</span></li>
            <li v-if="s.loaded && !s.totals.length" class="list-group-item text-muted">—</li>
          </ul>
        </div>
      </div>
    </div>
  </div>
</template>
