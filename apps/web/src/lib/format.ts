import { Ban, Banknote, CircleCheck, CircleHelp, Copy, Hourglass, Lock, LockOpen, MessageCircleQuestion, MessageSquareX, Search, ShieldAlert, Timer, TimerOff, type LucideIcon } from 'lucide-react'
import type { BankId, CaseStatus, FreezeStatus, MessageKind, Outcome, StepResult, Verdict } from './types'

export const BANKS: Record<BankId, string> = {
  BCB: 'Byte City Bank',
  DOEL: 'Doel Wallet',
  NEON: 'Neon Bank',
  OHB: 'Old Harbour Bank',
  SKY: 'Skyline Bank',
}
export const BANK_IDS = Object.keys(BANKS) as BankId[]

export type Tone = 'neutral' | 'info' | 'good' | 'violet' | 'warn' | 'bad'
/** Each status has its own icon, so statuses differ by more than colour. */
export interface StatusView { label: string; tone: Tone; icon: LucideIcon }

const readable = (code: string) => { const text = String(code ?? 'unknown').replaceAll('_', ' '); return text.charAt(0).toUpperCase() + text.slice(1) }
/** Looks up how to show a status. One we don't know yet shows its own name instead of breaking the page. */
export const statusOf = (views: Record<string, { label: string; tone: Tone; icon?: LucideIcon }>, key: string): StatusView => ({ icon: CircleHelp, ...(views[key] ?? { label: readable(key), tone: 'neutral' }) })
export const bankName = (id: BankId) => BANKS[id] ?? id ?? 'Unknown bank'

const isDate = (iso: string) => Number.isFinite(Date.parse(iso))
export const taka = (amount: number) => (Number.isFinite(amount) ? `৳${Math.round(amount).toLocaleString('en-IN')}` : 'Unknown')
export const usd = (amount: number) => {
  if (!Number.isFinite(amount)) return 'Unknown'
  return amount > 0 && amount < 0.0001 ? 'Under $0.0001' : `$${amount.toFixed(amount < 1 ? 4 : 2)}`
}
export const tokens = (count: number) => (Number.isFinite(count) ? (count >= 1000 ? `${(count / 1000).toFixed(count >= 100_000 ? 0 : 1)}k` : count.toLocaleString('en-US')) : '0')
export const latency = (ms: number) => (Number.isFinite(ms) ? (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`) : '—')
/** The city and its banks are in Dhaka, wherever the reader is. */
const ZONE = { timeZone: 'Asia/Dhaka' } as const
export const clock = (iso: string) => (isDate(iso) ? new Date(iso).toLocaleTimeString('en-GB', ZONE) : 'Unknown')
/** The time on the city's clock, without seconds. */
export const cityTime = (iso: string) => (isDate(iso) ? new Date(iso).toLocaleTimeString('en-GB', { ...ZONE, hour: '2-digit', minute: '2-digit' }) : 'Unknown')
export const day = (iso: string) => (isDate(iso) ? new Date(iso) : null)?.toLocaleDateString('en-GB', { ...ZONE, day: 'numeric', month: 'short', year: 'numeric' }) ?? 'Unknown'
/** The time today, or the date for anything older. */
export const when = (iso: string) => (day(iso) === day(new Date().toISOString()) ? clock(iso) : day(iso))
export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** A judgement of an account, in an officer's words. */
export const VERDICTS: Record<Verdict, { label: string; tone: Tone }> = {
  INVOLVED: { label: 'Part of the theft', tone: 'bad' }, UNSURE: { label: 'Unsure', tone: 'warn' }, INNOCENT: { label: 'Looks ordinary', tone: 'good' },
}

export const OUTCOMES: Record<Outcome, StatusView> = {
  recovered: { label: 'Frozen', tone: 'good', icon: Lock },
  partial: { label: 'Partly frozen', tone: 'warn', icon: Lock },
  lost: { label: 'Cashed out', tone: 'bad', icon: Banknote },
  rejected: { label: 'No theft found', tone: 'neutral', icon: Ban },
  duplicate: { label: 'Duplicate', tone: 'neutral', icon: Copy },
  released: { label: 'Released', tone: 'violet', icon: LockOpen },
  release_refused: { label: 'Release refused', tone: 'neutral', icon: Ban },
}

export const CASE_STATUS: Record<CaseStatus, StatusView> = {
  investigating: { label: 'Investigating', tone: 'info', icon: Search },
  unfinished: { label: 'Stopped with the run', tone: 'neutral', icon: Hourglass },
  closed: { label: 'Closed', tone: 'neutral', icon: CircleCheck },
}

export const FREEZE_STATUS: Record<FreezeStatus, StatusView> = {
  temporary: { label: 'Temporary', tone: 'warn', icon: Timer },
  confirmed: { label: 'Confirmed', tone: 'good', icon: Lock },
  under_review: { label: 'Under review', tone: 'info', icon: Search },
  released: { label: 'Released', tone: 'violet', icon: LockOpen },
  expired: { label: 'Expired', tone: 'neutral', icon: TimerOff },
}

export const MESSAGE_KIND: Record<MessageKind, StatusView> = {
  theft_report: { label: 'Theft report', tone: 'bad', icon: ShieldAlert },
  release_request: { label: 'Release request', tone: 'violet', icon: LockOpen },
  question: { label: 'Question', tone: 'info', icon: MessageCircleQuestion },
  no_request: { label: 'No request', tone: 'neutral', icon: MessageSquareX },
  unread: { label: 'Not read yet', tone: 'neutral', icon: Hourglass },
}

export const STEP_RESULT: Record<StepResult, { label: string; tone: Tone | null }> = {
  ok: { label: 'Done', tone: null },
  failed: { label: 'Refused or failed', tone: 'bad' },
}
