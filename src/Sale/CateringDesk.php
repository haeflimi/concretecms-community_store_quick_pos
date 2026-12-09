<?php

namespace CommunityStoreQuickPos\Sale;

use CommunityEventManager\Catering\CateringService;
use CommunityEventManager\Entity\Event;
use Concrete\Core\Error\UserMessageException;

/**
 * The "Catering" view of the register: the delivery list per catering slot of the register's event
 * (community_event_manager), with the store order status of each order advanced in bulk. Soft dependency: without the
 * event manager (or catering on the event) the view is not offered.
 */
class CateringDesk
{
    public static function isAvailable(): bool
    {
        return class_exists(CateringService::class);
    }

    public static function offers(?Event $event): bool
    {
        return $event !== null && self::isAvailable() && $event->isCateringEnabled();
    }

    /**
     * The slots with their order counts per status, and the orders of one slot (default: the next delivery).
     *
     * @return array{slots: array, slotID: int, orders: array, totals: array, flow: array, products: array}
     */
    public function overview(Event $event, int $slotID = 0): array
    {
        $catering = app(CateringService::class);
        $names = $catering->getStatusNames();
        $date = app('date');
        $all = $catering->getOrders($event);
        $slots = [];
        $bySlot = [];
        $next = 0;
        $now = new \DateTime();
        foreach ($catering->getSlots($event) as $slot) {
            $counts = array_fill_keys(array_keys($names), 0);
            foreach ($all as $order) {
                if ($order['slotID'] === $slot->getID() && isset($counts[$order['status']])) {
                    ++$counts[$order['status']];
                }
            }
            if ($next === 0 && $slot->getListedUntil() >= $now) {
                $next = $slot->getID();
            }
            $bySlot[$slot->getID()] = $slot;
            $slots[] = [
                'id' => $slot->getID(),
                'title' => $slot->getTitle(),
                'when' => $date->formatCustom('D H:i', $slot->getDeliveryStart()),
                'open' => $slot->isOpen($now),
                'counts' => $counts,
                'total' => array_sum($counts),
            ];
        }
        $ids = array_column($slots, 'id');
        if (!in_array($slotID, $ids, true)) {
            $slotID = $next ?: (int) ($ids[0] ?? 0);
        }
        $orders = $slotID ? array_values(array_filter($all, static fn ($o) => $o['slotID'] === $slotID)) : [];
        usort($orders, static fn ($a, $b) => [$a['seat'] ?? 'zzz', $a['name']] <=> [$b['seat'] ?? 'zzz', $b['name']]);

        return [
            'slots' => $slots,
            'slotID' => $slotID,
            'orders' => array_map(static function (array $o) use ($catering) {
                return [
                    'oID' => $o['oID'], 'name' => $o['name'], 'seat' => $o['seat'], 'paid' => $o['paid'], 'status' => $o['status'],
                    'next' => $catering->nextStatus($o['status']),
                    'items' => array_map(static fn ($i) => ['name' => $i['name'], 'qty' => $i['qty']], $o['items']),
                ];
            }, $orders),
            'totals' => $catering->totals($orders),
            'flow' => array_map(static fn ($h) => ['id' => $h, 'name' => $names[$h]], array_keys($names)),
            // what the crew can add to this slot by hand
            'products' => isset($bySlot[$slotID]) ? $catering->getProductOptions($bySlot[$slotID]) : [],
        ];
    }

    /**
     * The crew adds an order for a member, also after the slot's deadline: paid from the member's store credit when
     * it covers it, else an open bill.
     *
     * @throws UserMessageException
     *
     * @return array{orderID: int, paid: bool, total: float}
     */
    public function addOrder(Event $event, int $slotID, \Concrete\Core\User\UserInfo $customer, int $pID, int $qty, string $nonce, int $staffUID): array
    {
        $catering = app(CateringService::class);
        $slot = $catering->getSlot($slotID);
        if ($slot === null || $slot->getEvent()->getID() !== $event->getID()) {
            throw new UserMessageException(t('Unknown catering slot.'));
        }

        return $catering->placeOrder($event, $slot, $pID, $qty, $customer->getUserObject(), $nonce, true, $staffUID);
    }

    /**
     * @throws UserMessageException
     */
    public function cancelOrder(Event $event, int $oID, int $staffUID): void
    {
        app(CateringService::class)->cancelOrder($event, $oID, $staffUID);
    }

    /**
     * @param int[] $oIDs
     *
     * @throws UserMessageException
     */
    public function setStatus(Event $event, array $oIDs, string $status, int $staffUID): int
    {
        return app(CateringService::class)->setStatus($event, $oIDs, $status, $staffUID);
    }
}
