import { ExamResult } from "@/utils/types"
import { useState, useEffect, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { OverallQuestionTypeData } from "../configs/types"
import { SubjectType } from "@/utils/enums"
import { checkData, getPercentage } from "../configs/helpers"
import { getOverallQuestionTypesResultsApi } from "../apiClients"
import useAuthStore from "@/store/useAuthStore"
import { Language } from "@/utils/enums"

type Props = {
    examResultData: ExamResult | undefined
    examCode: string
    studentExamSessionId: string
    chapterId: number
    isGetDataResult?: boolean
    useBundle?: boolean
    preloaded?: OverallQuestionTypeData[] | null
    idLinkAccount?: number
}

const useQuestionTypesOverallChartContainer = ({
    examResultData,
    examCode,
    studentExamSessionId,
    chapterId,
    isGetDataResult = true,
    useBundle = false,
    preloaded,
    idLinkAccount
}: Props) => {
    const [isLoading, setLoading] = useState<boolean>(false)
    const [overallData, setOverallData] = useState<OverallQuestionTypeData[]>([])
    const { t } = useTranslation()
    const language = useAuthStore(state => state.language)
    const isKorean = language?.code === Language.ko;

    useEffect(() => {
        // Fetch mode: the screen can stay mounted (tab route), so another exam drops the previous chart and refetches
        if (!useBundle || (examCode && studentExamSessionId)) setOverallData([])
    }, [examCode, studentExamSessionId, idLinkAccount])

    // Bundle mode: data comes from the results bundle, never fetch here.
    // Same gating as the fetch flow: Math exams only.
    useEffect(() => {
        if (!useBundle || !isGetDataResult) return
        if (!examResultData || examResultData.type !== SubjectType.Math) {
            setOverallData([])
            return
        }
        setOverallData(preloaded?.slice(0, 6) ?? [])
    }, [useBundle, isGetDataResult, preloaded, examResultData?.type, examResultData?.examSessionId])

    useEffect(() => {
        if (useBundle) return
        // A response for previous params (exam or attempt changed meanwhile) is dropped
        let cancelled = false
        const fetchData = async () => {
            if (chapterId || !examCode || !examResultData || examResultData.type !== SubjectType.Math || checkData(overallData) || !isGetDataResult)
                return
            setLoading(true)
            try {
                const res = await getOverallQuestionTypesResultsApi(examCode, +(studentExamSessionId || 0))
                if (!cancelled) setOverallData(res.data?.data?.slice(0, 6) ?? [])
            } catch (error) {
                console.log(error)
            }
            setLoading(false)
        }
        fetchData()
        return () => {
            cancelled = true
        }
    }, [useBundle, examCode, isGetDataResult, examResultData?.type, examResultData?.examSessionId, studentExamSessionId, idLinkAccount, overallData.length === 0])

    const myData = useMemo(() => {
        if (!overallData?.length) return [0, 0, 0, 0, 0, 0]
        return overallData.map(i => getPercentage(i.totalCorrectQuestions, i.totalQuestions))
    }, [JSON.stringify(overallData)])

    const avgData = useMemo(() => {
        if (!overallData?.length) return [0, 0, 0, 0, 0, 0]
        return overallData.map(i => getPercentage(i.avgCorrectQuestions, i.totalQuestions))
    }, [JSON.stringify(overallData)])

    const categories = useMemo(() => {
        if (!overallData?.length) return ["", "", "", "", "", ""]
        return overallData.map(i => i.name)
    }, [JSON.stringify(overallData)])

    const shortCategories = useMemo(() => {
        if (!overallData?.length) return ["", "", "", "", "", ""]
        return overallData.map(i => i.name.slice(0, 4) + "...")
    }, [JSON.stringify(overallData)])

    const xAxisLabels = useMemo(() => {
        return categories.map((label, index) => {
            if (index === 0 || index === 3) return [label]
            return label.split(" ")
        })
    }, [JSON.stringify(categories)])

    const tooltipData = useMemo(() => {
        return categories.map((label, index) => {
            const data = overallData?.[index]
            const myValue = `${(!data?.totalQuestions ? 0 : (data.totalCorrectQuestions * 100) / data.totalQuestions).toFixed(2)}%`
            const avgValue = `${(!data?.totalQuestions ? 0 : (data.avgCorrectQuestions * 100) / data.totalQuestions).toFixed(2)}%`
            return { label, myValue, avgValue }
        })
    }, [JSON.stringify(overallData), JSON.stringify(categories)])

    return useMemo(() => ({
        isLoading,
        myData,
        avgData,
        categories,
        shortCategories,
        xAxisLabels,
        tooltipData,
    }), [isLoading, myData, avgData, categories, shortCategories, xAxisLabels, tooltipData])
}

export default useQuestionTypesOverallChartContainer