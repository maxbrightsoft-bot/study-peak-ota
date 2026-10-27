export enum ExamEvent {
  StartExam = "start-exam",
  TerminateExam = "terminate-exam",
  PauseResumeExam = "pause-resume-exam",
  RestartExam = "restart-exam",
  AddExtraDuration = "add-extra-duration-exam",
  TeacherKickOutStudent = "teacher-kick-out-student",
  StudentAttemptsFinished = "student-attempts-finished"
}

export enum ExamEditorType {
  Korea,
  Math
}

export enum QuestionAnswerType {
  SingleChoice,
  MultipleChoice,
  ShortAnswer,
  OrderMatters,
  OrderDoesNotMatters,
  SynonymProcessing,
  MultipleCorrectAnswers
}

export enum ExamStatus {
  Default,
  Pending,
  InProgress,
  Completed,
  Paused
}

export enum ExamStatusView {
  MyOverall,
  MyAnswers,
  SolutionOrder,
  CompareSolution,
  QuestionAnalysis,
  IncorrectAnswerNotes,
  Comments
}

export enum AnswerResponseSignal {
  Purple,
  Red,
  Yellow,
  Green,
  Black
}

export enum ProblemKey {
  TrickyProblem,
  ProtractedProblem,
  GradesByTerritory,
  Vulnerable
}

export enum PopQuizSolveTarget {
  Child,
  Friend,
  Group,
  Myself
}

export enum ExamSessionType {
  Default,
  Merged,
  PopQuiz
}

export enum ExamType {
  Normal = 0,
  PopQuiz = 1
}

export enum ConfidenceLevel {
  Sure = 1,
  Unsure = 2,
  Random = 3
}
