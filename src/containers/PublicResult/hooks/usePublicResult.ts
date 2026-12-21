import { useCallback, useEffect, useRef, useState } from 'react'
import type { PublicResultLink } from '@/navigators/publicResultLink'
import { getPublicResultSummaryApi } from '../apiClients'
import { PublicLinkError, toPublicLinkError } from '../configs/publicLinkError'
import type { PublicResultSummary } from '../configs/type'

const isLinkGone = (error: PublicLinkError) => error.kind === 'revoked' || error.kind === 'expired'

/**
 * Public result link state. The summary is loaded once per screen open (each 200 counts a view);
 * switching exams never calls it again. Never touches the signed-in session.
 */
const usePublicResult = ({ domain, token }: PublicResultLink) => {
  const [summary, setSummary] = useState<PublicResultSummary>()
  const [selectedId, setSelectedId] = useState<number>()
  /** Screen-level error: invalid link (404 / 410, or 410 from any later call), or a failed summary load. */
  const [error, setError] = useState<PublicLinkError>()
  /** Error of the selected exam's result (network / 429) while the summary is fine. */
  const [resultError, setResultError] = useState<PublicLinkError>()
  /** Exams whose bundle / notes answered 404 after the summary loaded (deleted or hidden since the send). */
  const [unavailableIds, setUnavailableIds] = useState<number[]>([])
  /** Bumped to remount the result (retry after a result-level error) without a new summary call. */
  const [resultKey, setResultKey] = useState(0)
  /** Bumped on every new error, so an error state restarts its 429 countdown. */
  const [errorSeq, setErrorSeq] = useState(0)
  const [isLoading, setLoading] = useState(true)

  const selectedIdRef = useRef<number | undefined>(undefined)
  selectedIdRef.current = selectedId
  const requestSeqRef = useRef(0)

  const loadSummary = useCallback(async () => {
    const seq = ++requestSeqRef.current
    setLoading(true)
    setError(undefined)
    try {
      const res = await getPublicResultSummaryApi({ domain, token })
      if (seq !== requestSeqRef.current) return
      const data: PublicResultSummary | undefined = res.data
      setSummary(data)
      setUnavailableIds([])
      setResultError(undefined)
      // The BE sends exams newest first: the first one is the default pick.
      const first = data?.exams?.[0]?.studentExamSessionId
      setSelectedId(first)
      // Nothing left to show (every attempt deleted or hidden since the send): same as an unknown link.
      if (!first) setError({ kind: 'notFound' })
    } catch (err) {
      if (seq !== requestSeqRef.current) return
      setError(toPublicLinkError(err))
      setErrorSeq(value => value + 1)
    } finally {
      if (seq === requestSeqRef.current) setLoading(false)
    }
  }, [domain, token])

  useEffect(() => {
    loadSummary()
    return () => {
      requestSeqRef.current += 1
    }
  }, [loadSummary])

  const selectExam = useCallback((studentExamSessionId: number) => {
    setSelectedId(studentExamSessionId)
    setResultError(undefined)
  }, [])

  /** Error from a public bundle / notes call of one exam. A 410 always wins screen-wide. */
  const handleResultError = useCallback((err: PublicLinkError, studentExamSessionId: number) => {
    if (isLinkGone(err)) {
      setError(err)
      setErrorSeq(value => value + 1)
      return
    }
    // A late answer for an exam that is no longer selected changes nothing.
    if (studentExamSessionId !== selectedIdRef.current) return
    if (err.kind === 'notFound') {
      setUnavailableIds(ids => (ids.includes(studentExamSessionId) ? ids : [...ids, studentExamSessionId]))
      return
    }
    setResultError(err)
    setErrorSeq(value => value + 1)
  }, [])

  /** Retry: reload the summary only if it never loaded; otherwise just remount the selected result. */
  const reload = useCallback(() => {
    if (!summary) {
      loadSummary()
      return
    }
    setResultError(undefined)
    setResultKey(value => value + 1)
  }, [summary, loadSummary])

  return {
    summary,
    selectedId,
    selectExam,
    error,
    reload,
    isLoading,
    resultError,
    unavailableIds,
    resultKey,
    errorSeq,
    handleResultError
  }
}

export default usePublicResult
