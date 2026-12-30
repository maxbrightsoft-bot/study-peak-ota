import { useState, useEffect, useMemo } from "react"
import {
    getQuestionTimeCategoriesResultsApi,
} from "../apiClients"
import { QuestionTimeCategoryData } from "@/utils/types"
import { checkData } from "../configs/helpers"

type Props = {
    examCode: string
    studentExamSessionId: string
    chapterId: number
    isGetDataResult?: boolean
    useBundle?: boolean
    preloaded?: QuestionTimeCategoryData[] | null
    idLinkAccount?: number
}

const useOverallTimeChartContainer = ({
    examCode,
    studentExamSessionId,
    chapterId,
    isGetDataResult = true,
    useBundle = false,
    preloaded,
    idLinkAccount
}: Props) => {
    const [isLoading, setLoading] = useState<boolean>(false)
    const [categories, setCategories] = useState<QuestionTimeCategoryData[]>([])

    // Bundle mode: data comes from the results bundle, never fetch here
    useEffect(() => {
        if (!useBundle || !isGetDataResult) return
        setCategories(preloaded ?? [])
    }, [useBundle, isGetDataResult, preloaded])

    // Fetch mode: the screen can stay mounted (tab route), so another exam or attempt drops the previous chart and refetches
    useEffect(() => {
        if (!useBundle) setCategories([])
    }, [examCode, studentExamSessionId, idLinkAccount])

    useEffect(() => {
        if (useBundle) return
        // A response for previous params (exam or attempt changed meanwhile) is dropped
        let cancelled = false
        const fetchData = async () => {
            if (chapterId || !examCode || checkData(categories) || !isGetDataResult) return
            setLoading(true)
            try {
                const res = await getQuestionTimeCategoriesResultsApi(examCode, +(studentExamSessionId || 0))
                    
                if (!cancelled) setCategories(res.data?.data ?? [])
            } catch (error) {
                console.log(error)
            }
            setLoading(false)
        }
        fetchData()
        return () => {
            cancelled = true
        }
    }, [useBundle, examCode, isGetDataResult, JSON.stringify(categories), studentExamSessionId, chapterId, idLinkAccount])
    return useMemo(() => ({
        isLoading,
        categories
    }), [isLoading, categories])
}

export default useOverallTimeChartContainer
