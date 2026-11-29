"use client";

import { useLinkStatus } from "next/link";

// Lets the enclosing link show feedback while its destination is loading.
export function LinkPending() {
  const { pending } = useLinkStatus();
  return <span hidden data-link-pending={pending || undefined} />;
}
