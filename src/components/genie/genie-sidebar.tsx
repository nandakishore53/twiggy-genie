"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  LogOut,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { BrandLogo } from "@/components/brand/brand-logo";
import { LoadingSpinner, Skeleton, UserAvatar } from "@/components/shared/feedback";
import { Button } from "@/components/ui/button";
import {
  groupConversationsByDate,
  type ConversationSummary,
} from "@/hooks/use-conversations";
import { cn } from "@/lib/utils";

interface GenieSidebarProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  loading: boolean;
  userName: string;
  userEmail: string | null;
  onNewChat: () => void;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onLogout: () => void;
  loggingOut: boolean;
  onCollapse?: () => void;
  onCloseMobile?: () => void;
}

export function GenieSidebar({
  conversations,
  activeId,
  loading,
  userName,
  userEmail,
  onNewChat,
  onSelect,
  onRename,
  onDelete,
  onLogout,
  loggingOut,
  onCollapse,
  onCloseMobile,
}: GenieSidebarProps) {
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editValue, setEditValue] = React.useState("");
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const groups = React.useMemo(
    () => groupConversationsByDate(conversations),
    [conversations],
  );

  async function saveRename(id: string) {
    if (!editValue.trim()) {
      setEditingId(null);
      return;
    }
    setBusyId(id);
    await onRename(id, editValue);
    setBusyId(null);
    setEditingId(null);
  }

  async function confirmDelete(id: string) {
    setBusyId(id);
    await onDelete(id);
    setBusyId(null);
    setConfirmDeleteId(null);
  }

  return (
    <div className="flex h-full min-h-0 flex-col border-r border-[#E2E8F0] bg-white">
      <div className="flex h-[60px] shrink-0 items-center justify-between px-4">
        <Link href="/genie" aria-label="Twiggy Genie" className="inline-flex">
          <BrandLogo markSize={30} />
        </Link>
        {onCloseMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        ) : onCollapse ? (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Collapse sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A] cursor-pointer"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <div className="px-3 pb-3">
        <Button
          type="button"
          variant="primary"
          size="md"
          onClick={() => {
            onNewChat();
            onCloseMobile?.();
          }}
          className="w-full justify-start"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New chat
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4">
        {loading ? (
          <div className="space-y-2 pt-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-4/5" />
          </div>
        ) : groups.length === 0 ? (
          <div className="mt-6 rounded-[14px] bg-[#F8FBFF] px-3 py-5 text-center">
            <MessageSquare className="mx-auto h-5 w-5 text-[#64748B]" />
            <p className="mt-2 text-xs font-medium text-[#475569]">
              No conversations yet. Start a chat to order with Genie.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.label}>
                <p className="mb-1.5 px-2 text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748B]">
                  {group.label}
                </p>
                <ul className="space-y-0.5">
                  {group.items.map((c) => {
                    const isActive = c.id === activeId;
                    const isEditing = editingId === c.id;
                    const isConfirmingDel = confirmDeleteId === c.id;

                    return (
                      <li key={c.id} className="group relative">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void saveRename(c.id);
                            }}
                            className="flex items-center gap-1 rounded-[10px] border border-[#2563EB] bg-white px-2 py-1"
                          >
                            <input
                              autoFocus
                              value={editValue}
                              onChange={(e) => setEditValue(e.target.value)}
                              aria-label="Conversation title"
                              className="min-w-0 flex-1 bg-transparent text-xs font-medium text-[#0F172A] focus:outline-none"
                              maxLength={80}
                            />
                            <button
                              type="submit"
                              aria-label="Save title"
                              disabled={busyId === c.id}
                              className="rounded p-1 text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Cancel rename"
                              onClick={() => setEditingId(null)}
                              className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        ) : isConfirmingDel ? (
                          <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-2 text-xs">
                            <span className="truncate font-medium text-[#991B1B]">
                              Delete chat?
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyId === c.id}
                                onClick={() => void confirmDelete(c.id)}
                                className="rounded bg-[#DC2626] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C] cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[#475569] hover:bg-white cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div
                            className={cn(
                              "flex items-center gap-1 rounded-[10px] px-2 py-2 text-xs transition-colors",
                              isActive
                                ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8]"
                                : "font-medium text-[#334155] hover:bg-[#F8FBFF]",
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelect(c.id);
                                onCloseMobile?.();
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                            >
                              <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
                              <span className="truncate">{c.title}</span>
                            </button>
                            <div
                              className={cn(
                                "flex shrink-0 items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity",
                                isActive && "sm:opacity-100",
                              )}
                            >
                              <button
                                type="button"
                                aria-label={`Rename ${c.title}`}
                                onClick={() => {
                                  setEditValue(c.title);
                                  setEditingId(c.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded p-1 text-[#64748B] hover:bg-white hover:text-[#2563EB] cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Delete ${c.title}`}
                                onClick={() => {
                                  setConfirmDeleteId(c.id);
                                  setEditingId(null);
                                }}
                                className="rounded p-1 text-[#64748B] hover:bg-white hover:text-[#DC2626] cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="shrink-0 space-y-1 border-t border-[#E2E8F0] p-3">
        <Link
          href="/onboarding"
          className="flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-xs font-semibold text-[#475569] transition-colors hover:bg-[#EFF6FF] hover:text-[#0F172A]"
        >
          <Settings2 className="h-4 w-4 text-[#64748B]" />
          Edit preferences
        </Link>

        <div className="flex items-center justify-between gap-2 rounded-[12px] bg-[#F8FBFF] p-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <UserAvatar name={userName} className="h-8 w-8 text-xs" />
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-[#0F172A]">
                {userName}
              </p>
              {userEmail ? (
                <p className="truncate text-[11px] text-[#64748B]">{userEmail}</p>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            disabled={loggingOut}
            aria-label="Sign out"
            title="Sign out"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[#64748B] hover:bg-white hover:text-[#DC2626] disabled:opacity-50 cursor-pointer"
          >
            {loggingOut ? (
              <LoadingSpinner label="Signing out" />
            ) : (
              <LogOut className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MobileSidebarDrawer({
  open,
  onClose,
  ...props
}: Omit<GenieSidebarProps, "onCloseMobile"> & { open: boolean; onClose: () => void }) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#0F172A]/35 backdrop-blur-[1px]"
          />
          <motion.div
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="relative h-dvh max-h-dvh w-[280px] max-w-[85vw] overflow-hidden shadow-2xl"
          >
            <GenieSidebar {...props} onCloseMobile={onClose} />
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
