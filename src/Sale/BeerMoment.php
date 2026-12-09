<?php

namespace CommunityStoreQuickPos\Sale;

use CommunityEventManager\Event\EventService;
use CommunityEventManager\Moment\MomentFeed;
use CommunityStoreQuickPos\Settings;
use Concrete\Core\User\UserInfoRepository;

/**
 * "Somebody got a beer": a sale with products of the chosen store product group (Dashboard › Store › Quick POS ›
 * Settings) becomes a moment of the running event (community_event_manager: overlay on the big screens and the live
 * dashboard). Soft dependency: without the event manager, a running event or a chosen group nothing happens.
 */
class BeerMoment
{
    public const SETTING = 'moments.beer_group';

    public static function isAvailable(): bool
    {
        return class_exists(MomentFeed::class);
    }

    /**
     * @param array{uID?: int, lines?: array<int, array{pID: int, name: string, qty: float}>} $sale arguments of SaleService::EVENT_SALE
     */
    public static function onSale(array $sale): void
    {
        $gID = (int) Settings::get(self::SETTING, 0);
        $lines = (array) ($sale['lines'] ?? []);
        if ($gID <= 0 || $lines === [] || !self::isAvailable()) {
            return;
        }
        $pIDs = array_values(array_unique(array_map(static fn (array $line): int => (int) $line['pID'], $lines)));
        $inGroup = array_map('intval', app('database/connection')->fetchFirstColumn(
            'SELECT pID FROM CommunityStoreProductGroups WHERE gID = ? AND pID IN (' . implode(',', $pIDs) . ')',
            [$gID]
        ));
        $qty = 0.0;
        $names = [];
        foreach ($lines as $line) {
            if (in_array((int) $line['pID'], $inGroup, true)) {
                $qty += (float) $line['qty'];
                $names[(string) $line['name']] = true;
            }
        }
        if ($qty <= 0) {
            return;
        }
        $event = app(EventService::class)->getCurrentCheckinEvent();
        if ($event === null) {
            return;
        }
        $uID = (int) ($sale['uID'] ?? 0);
        $user = $uID > 0 ? app(UserInfoRepository::class)->getByID($uID) : null;
        $participant = $uID > 0 ? app(\CommunityEventManager\Participation\ParticipationService::class)->getParticipant($event, $uID) : null;
        app(MomentFeed::class)->push($event, MomentFeed::BEER, MomentFeed::person($user) + [
            'seat' => $participant ? $participant->getVisibleSeatID() : null,
            'product' => count($names) === 1 ? (string) array_key_first($names) : '',
            'qty' => $qty,
        ]);
    }
}
