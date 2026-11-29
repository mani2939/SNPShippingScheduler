import type { InventoryMonth } from "../../../lib/inventory-store";
import { inventoryMoney as money } from "../../../lib/inventory-calculations";
export const monthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export default function InventoryChart({
  months,
  year,
}: {
  months: InventoryMonth[];
  year: number;
}) {
  const maximum = Math.max(
    100,
    ...months.flatMap((month) => [month.sales_pence, month.cogs_pence]),
  );
  const hasData = months.some((month) => month.order_count > 0);
  return (
    <div className="oi-chart">
      <div className="oi-chart-legend">
        <span>
          <i /> Sales
        </span>
        <span>
          <i /> COGS
        </span>
      </div>
      <svg
        viewBox="0 0 760 225"
        role="img"
        aria-label={`Monthly sales and cost of goods sold for ${year}. Exact values are in the monthly table below.`}
      >
        {[0, 0.5, 1].map((fraction) => (
          <g key={fraction}>
            <line
              x1="64"
              x2="744"
              y1={175 - fraction * 140}
              y2={175 - fraction * 140}
              stroke="#e3e9e0"
              strokeDasharray="4 5"
            />
            <text
              x="54"
              y={180 - fraction * 140}
              textAnchor="end"
              fill="#798273"
              fontSize="10"
            >
              {new Intl.NumberFormat("en-GB", {
                style: "currency",
                currency: "GBP",
                notation: "compact",
                maximumFractionDigits: 1,
              }).format((maximum * fraction) / 100)}
            </text>
          </g>
        ))}
        {months.map((month, index) => (
          <g key={month.month}>
            <title>
              {monthNames[index]} {year}: Sales {money(month.sales_pence)}, COGS{" "}
              {money(month.cogs_pence)}, profit {money(month.profit_pence)}
            </title>
            <rect
              x={78 + index * 55}
              y={175 - (month.sales_pence / maximum) * 140}
              width="17"
              height={(month.sales_pence / maximum) * 140}
              rx="5"
              fill="#233b2b"
            />
            <rect
              x={98 + index * 55}
              y={175 - (month.cogs_pence / maximum) * 140}
              width="17"
              height={(month.cogs_pence / maximum) * 140}
              rx="5"
              fill="#b2cf79"
            />
            <text
              x={96 + index * 55}
              y="202"
              textAnchor="middle"
              fill="#798273"
              fontSize="11"
            >
              {monthNames[index]}
            </text>
          </g>
        ))}
        {!hasData && (
          <text
            x="410"
            y="100"
            textAnchor="middle"
            fill="#798273"
            fontSize="14"
          >
            Create your first order to see the sales report
          </text>
        )}
      </svg>
    </div>
  );
}
