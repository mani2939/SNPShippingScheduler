"use client";

import { useId } from "react";

type Workspace = "dispatch" | "inventory" | "accounting";
export default function AdminWorkspaceSwitcher({
  current,
  disabled = false,
  hasUnsavedChanges = false,
}: {
  current: Workspace;
  disabled?: boolean;
  hasUnsavedChanges?: boolean;
}) {
  const id = useId();
  return (
    <div className="admin-workspace-switcher">
      <label htmlFor={id}>Workspace</label>
      <select
        id={id}
        aria-label="Switch admin workspace"
        value={current}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          if (next === current) return;
          if (hasUnsavedChanges && !window.confirm("Switch workspace? Unsaved changes will be lost.")) {
            event.target.value = current;
            return;
          }
          window.location.assign(next === "accounting" ? "/admin/accounting" : next === "inventory" ? "/admin/order-inventory" : "/admin");
        }}
      >
        <option value="dispatch">Dispatch</option>
        <option value="inventory">Order Inventory</option>
        <option value="accounting">Accounting</option>
      </select>
    </div>
  );
}
