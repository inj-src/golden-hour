import { query } from './api'
import type { CaseDetail, CaseSummary } from './types'
import { useLive } from './useLive'

export const useCases = (run: string) => useLive<CaseSummary[]>(`/cases${query({ run })}`)
export const useCase = (id: string) => useLive<CaseDetail>(`/cases/${encodeURIComponent(id)}`)
