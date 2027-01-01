import type { ReactNode } from "react";

type IconName = "arrow" | "calendar" | "check" | "close" | "coffee" | "leaf" | "pin" | "shield" | "users" | "wifi" | "bed" | "clock" | "grid" | "chart" | "logout" | "file" | "info";

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const shared = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    focusable: false as const,
  };

  const paths: Record<IconName, ReactNode> = {
    arrow: <><path d="M4.5 12h14" /><path d="m13 6.5 5.5 5.5-5.5 5.5" /></>,
    calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17" /><path d="M8 13.5h.01M12 13.5h.01M16 13.5h.01M8 16.5h.01M12 16.5h.01" /></>,
    check: <path d="m5 12.5 4.2 4.2L19.5 6.8" />,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
    coffee: <><path d="M4 9h13v6.5A3.5 3.5 0 0 1 13.5 19h-6A3.5 3.5 0 0 1 4 15.5V9Z" /><path d="M17 10h1a2.5 2.5 0 0 1 0 5h-1M7 5c0-1 1-1.2 1-2M11 5c0-1 1-1.2 1-2" /></>,
    leaf: <><path d="M20.5 3.5C12 3.5 5 5.8 5 12.7c0 3 2.2 5.3 5.1 5.3 6.2 0 10.4-6.3 10.4-14.5Z" /><path d="M3.5 21c2.2-4.7 6.3-8.2 12-11" /></>,
    pin: <><path d="M19 10.2c0 5.1-7 10.3-7 10.3S5 15.3 5 10.2a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.2" /></>,
    shield: <><path d="M12 3 19 6v5c0 4.4-2.8 7.8-7 10-4.2-2.2-7-5.6-7-10V6l7-3Z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></>,
    users: <><circle cx="9" cy="8" r="3" /><path d="M3.5 20v-1.8A4.2 4.2 0 0 1 7.7 14h2.6a4.2 4.2 0 0 1 4.2 4.2V20M16 5.3a3 3 0 0 1 0 5.8M17 14.2a4.1 4.1 0 0 1 3.5 4.1V20" /></>,
    wifi: <><path d="M3 9a14.5 14.5 0 0 1 18 0M6.5 12.5a9 9 0 0 1 11 0M10 16a3.5 3.5 0 0 1 4 0" /><circle cx="12" cy="19.5" r=".8" fill="currentColor" stroke="none" /></>,
    bed: <><path d="M3 19V7M3 15h18v4M21 19V11a3 3 0 0 0-3-3h-5v7M3 11h10" /><circle cx="7" cy="10" r="2" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,
    grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>,
    chart: <><path d="M4 20V11M10 20V5M16 20v-7M22 20H2" /><path d="M4 8V5M16 10V7M10 2v1" /></>,
    logout: <><path d="M10 4H5.5A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20H10" /><path d="M14 16l4-4-4-4M18 12H8" /></>,
    file: <><path d="M6 3.5h8l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V3.5Z" /><path d="M14 3.5v4h4M9 12h6M9 16h6" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5h.01" /></>,
  };

  return <svg {...shared}>{paths[name]}</svg>;
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 44 44" fill="none">
        <path d="M7 32.5 22 7l15 25.5H7Z" stroke="currentColor" strokeWidth="1.6" />
        <path d="m14 32.5 8-13.8 8 13.8M17 27.3h10" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="22" cy="13" r="2" fill="currentColor" />
      </svg>
    </span>
  );
}

export { BrandMark, Icon };
export type { IconName };
