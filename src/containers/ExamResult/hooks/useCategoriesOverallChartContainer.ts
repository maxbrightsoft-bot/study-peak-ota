import { useState, useEffect, useMemo } from "react"
import { useTranslation } from "react-i18next"
import { getOverallCategoriesResultsApi } from "../apiClients"
import { ExamResult, OverallCategoryData } from "@/utils/types"
import { checkData, getPercentage } from "../configs/helpers"
import useAuthStore from "@/store/useAuthStore"
import { Language } from "@/utils/enums"

type Props = {
    examResultData: ExamResult | undefined
    examCode: string
    studentExamSessionId: string
    chapterId: number
    useSubcategories?: boolean
    isGetDataResult?: boolean
    useBundle?: boolean
    preloaded?: OverallCategoryData[] | null
    idLinkAccount?: number
}

const useCategoriesOverallChartContainer = ({
    examResultData,
    examCode,
    studentExamSessionId,
    chapterId,
    useSubcategories = false,
    isGetDataResult = true,
    useBundle = false,
    preloaded,
    idLinkAccount
}: Props) => {
    const [isLoading, setLoading] = useState<boolean>(false)
    const [overallData, setOverallData] = useState<OverallCategoryData[]>([])
    const { t } = useTranslation()
    const language = useAuthStore(state => state.language)
    const isKorean = language?.code === Language.ko;

    // Bundle mode: data comes from the results bundle, never fetch here.
    // Same gating as the fetch flow: subcategories only once the exam result is known.
    useEffect(() => {
        if (!useBundle || !isGetDataResult) return
        if (useSubcategories && !examResultData) {
            setOverallData([])
            return
        }
        setOverallData(preloaded?.slice(0, 6) ?? [])
    }, [useBundle, isGetDataResult, preloaded, useSubcategories, !!examResultData])

    // Fetch mode: the screen can stay mounted (tab route), so another exam or attempt drops the previous chart and refetches
    useEffect(() => {
        if (!useBundle) setOverallData([])
    }, [examCode, studentExamSessionId, idLinkAccount])

    useEffect(() => {
        if (useBundle) return
        // A response for previous params (exam or attempt changed meanwhile) is dropped
        let cancelled = false
        const fetchData = async () => {
            if (
                chapterId ||
                !examCode ||
                (useSubcategories && !examResultData) ||
                checkData(overallData) ||
                !isGetDataResult
            ) return
            setLoading(true)
            try {
                const res = await getOverallCategoriesResultsApi(examCode, +(studentExamSessionId || 0), useSubcategories)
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
    }, [useBundle, useSubcategories, examCode, isGetDataResult, examResultData?.type, studentExamSessionId, examResultData?.examSessionId, idLinkAccount, JSON.stringify(overallData)])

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
        return overallData.map(i => i.categoryName)
    }, [JSON.stringify(overallData)])

    const shortCategories = useMemo(() => {
        if (!overallData?.length) return ["", "", "", "", "", ""]
        return overallData.map(i => i.categoryName.slice(0, 4) + "...")
    }, [JSON.stringify(overallData)])

    const xAxisLabels = useMemo(() => {
        return categories.map((label, index) => {
            if (index === 0 || index === 3) return [label]
            const texts = label.split(" ")
            const middle = Math.floor(texts.length / 2)
            return [texts.slice(0, middle).join(" "), texts.slice(middle).join(" ")]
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

export default useCategoriesOverallChartContainer