import { OrderBy } from "@/utils/enums";
import { CategoryResponse, EffectSize, ExamResult, ExamSession, LongTimeSpendQuestion, OverallCategoryData, OverallExamResultResponse, QuestionTimeCategoryData, TimelyOrderQuestion } from "@/utils/types";

export type Category = {
  id: number;
  name: string;
  numberOfChildren?: number;
  numberOfQuestions?: number;
  parentCategoryId?: number | null;
  path?: string;
};

export type ExamSessionData = {
  code: string
}

export type GroupExamSession = {
  [key: string]: ExamSession[]
}

export type OverallQuestionTypeData = {
    name: string
    questionTypeId: number
    totalCorrectQuestions: number
    avgCorrectQuestions: number
    totalQuestions: number
}

export type ExamResultRequest = {
    studentExamSessionId?: any
    mergedIds?: string
    useSubcategories?: boolean
}

export type ExamResultBundlePart =
    | 'result'
    | 'longTimeSpend'
    | 'effectSize'
    | 'timelyOrderQuestion'
    | 'categories'
    | 'overall'
    | 'overallQuestionTypes'
    | 'overallCategories'
    | 'overallSubcategories'
    | 'questionTimes'

// A part that was not requested is null (the key is still present).
export type ExamResultBundleResponse = {
    result: ExamResult | null
    longTimeSpend: LongTimeSpendQuestion[] | null
    effectSize: EffectSize[] | null
    timelyOrderQuestion: TimelyOrderQuestion[] | null
    categories: CategoryResponse[] | null
    overall: OverallExamResultResponse | null
    overallQuestionTypes: OverallQuestionTypeData[] | null
    overallCategories: OverallCategoryData[] | null
    overallSubcategories: OverallCategoryData[] | null
    questionTimes: QuestionTimeCategoryData[] | null
}

export type ExamFormRequest = {
    studentExamSessionIds: number[]
}

export enum StudentExamSessionSortBy {
    CreatedAt = "CreatedAt",
    StartTime = "StartTime",
    EndTime = "ExamSession.EndTime",
    Score = "StudentExamResult.Score",
    StudentName = "Student.UserProfile.FullName"
}

export type StudentExamSessionQuery = {
    sortColumnName?: StudentExamSessionSortBy,
    textSearch?: string,
    isSelected?: boolean,
    studentId?: number,
    sortColumnDirection?: OrderBy,
}