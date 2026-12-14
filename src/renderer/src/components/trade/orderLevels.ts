import type { PerpOrder } from "@/lib/hl/types";

type Level = { title: string; tone: "up" | "down" | "text" };

function label(order: PerpOrder): Level {
  const buy = order.side === "long";
  const tone = buy ? "up" : "down";
  if (order.isTrigger) {
    if (/take profit/i.test(order.orderType)) return { title: "Take profit", tone: "up" };
    if (order.reduceOnly || order.isPositionTpsl) return { title: "Stop loss", tone: "down" };
    return { title: buy ? "Long stop" : "Short stop", tone };
  }
  if (order.reduceOnly) return { title: buy ? "Close short" : "Close long", tone };
  return { title: buy ? "Long limit" : "Short limit", tone };
}

/** One marker per price, including orders waiting for their entry to fill. */
export function orderLevels(coin: string, orders: readonly PerpOrder[]) {
  const levels = new Map<number, Level & { count: number }>();
  for (const order of orders) {
    if (order.coin !== coin || (!order.isTrigger && !/limit$/i.test(order.orderType))) continue;
    // Match the trigger price in Orders. A stop market's limit is a slippage bound.
    const price = order.isTrigger ? order.triggerPx : order.limitPx;
    if (price == null || !Number.isFinite(price) || price <= 0) continue;

    const level = levels.get(price);
    const { title, tone } = label(order);
    if (!level) levels.set(price, { title, tone, count: 1 });
    else {
      level.count++;
      if (level.title !== title) level.title = "";
      if (level.tone !== tone) level.tone = "text";
    }
  }
  for (const level of levels.values()) {
    if (level.count > 1) level.title = level.title ? `${level.title} ×${level.count}` : `${level.count} orders`;
  }
  return levels;
}
