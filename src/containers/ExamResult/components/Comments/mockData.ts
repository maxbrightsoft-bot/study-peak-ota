import { ExamComment } from './types'

export const getInitialMockComments = (lang = 'vi'): ExamComment[] => {
  const now = Date.now()
  const hours = (h: number) => new Date(now - h * 3600 * 1000).toISOString()
  const days = (d: number) => new Date(now - d * 86400 * 1000).toISOString()

  const normalizedLang = lang.toLowerCase()
  const isEn = normalizedLang.startsWith('en')
  const isKo = normalizedLang.startsWith('ko')

  if (isEn) {
    return [
      {
        id: 1,
        author: {
          id: 101,
          name: 'Mr. David (Teacher)',
          role: 'Teacher',
          isTeacher: true,
          badge: 'Subject Teacher'
        },
        content:
          'Congratulations to everyone on completing the exam! Overall the score distribution is quite balanced, and you did well on the basics and algebra. However, on #Question 12 and #Question 15 – common mistakes came from transforming equations too quickly without setting domain conditions. Please review the detailed solutions!',
        createdAt: days(1),
        replies: [
          {
            id: 11,
            commentId: 1,
            replyToAuthorName: 'Mr. David (Teacher)',
            author: {
              id: 201,
              name: 'Alex Johnson',
              role: 'Student',
              badge: 'Student'
            },
            content:
              'Thank you teacher! On #Question 12 I solved it with a calculator but forgot to eliminate extraneous roots 😭 Thanks for the reminder!',
            createdAt: hours(20)
          },
          {
            id: 12,
            commentId: 1,
            replyToAuthorName: 'Alex Johnson',
            author: {
              id: 101,
              name: 'Mr. David (Teacher)',
              role: 'Teacher',
              isTeacher: true,
              badge: 'Subject Teacher'
            },
            content:
              'Just learn from this so you do not lose points on the real exam! Keep up the good work.',
            createdAt: hours(18)
          }
        ]
      },
      {
        id: 2,
        author: {
          id: 202,
          name: 'Sarah Chen',
          role: 'Student',
          badge: 'Student'
        },
        content:
          'May I ask if there is a quick way to calculate the second derivative on #Question 8 without expanding the entire algebraic identity? My manual calculation was too long and I almost ran out of time.',
        createdAt: hours(15),
        taggedQuestion: 8,
        questionNumber: 8,
        replies: [
          {
            id: 21,
            commentId: 2,
            replyToAuthorName: 'Sarah Chen',
            author: {
              id: 203,
              name: 'Brian Lee',
              role: 'Student',
              badge: 'Student'
            },
            content:
              'You can use the product rule (u.v)\' = u\'v + uv\' and solve it in just 3 lines!',
            createdAt: hours(14)
          }
        ]
      }
    ]
  }

  if (isKo) {
    return [
      {
        id: 1,
        author: {
          id: 101,
          name: '민 선생님 (교사)',
          role: 'Teacher',
          isTeacher: true,
          badge: '과목 교사'
        },
        content:
          '시험을 마친 학생 여러분 모두 수고하셨습니다! 전반적으로 점수 분포가 고르고 기초 및 대수 문제를 잘 해결했습니다. 다만 #12번과 #15번 문제에서 정의역 조건을 확인하지 않고 성급하게 식을 변형하여 감점된 경우가 많았습니다. 상세 해설을 꼭 확인해 보세요!',
        createdAt: days(1),
        replies: [
          {
            id: 11,
            commentId: 1,
            replyToAuthorName: '민 선생님 (교사)',
            author: {
              id: 201,
              name: '김서연',
              role: 'Student',
              badge: '학생'
            },
            content:
              '선생님, #12번 문제에서 계산기로 근을 구했는데 무연근을 제외하는 것을 깜빡했습니다 😭 짚어주셔서 감사합니다!',
            createdAt: hours(20)
          },
          {
            id: 12,
            commentId: 1,
            replyToAuthorName: '김서연',
            author: {
              id: 101,
              name: '민 선생님 (교사)',
              role: 'Teacher',
              isTeacher: true,
              badge: '과목 교사'
            },
            content:
              '실전 시험에서 실수하지 않도록 복습하면 됩니다! 계속해서 좋은 페이스를 유지해 보세요.',
            createdAt: hours(18)
          }
        ]
      },
      {
        id: 2,
        author: {
          id: 202,
          name: '이지은',
          role: 'Student',
          badge: '학생'
        },
        content:
          '#8번 문제에서 곱셈 공식을 전부 전개하지 않고 2계 도함수를 빠르게 구하는 공식이 있을까요? 서술형으로 풀다 보니 시간이 너무 부족했습니다.',
        createdAt: hours(15),
        taggedQuestion: 8,
        questionNumber: 8,
        replies: [
          {
            id: 21,
            commentId: 2,
            replyToAuthorName: '이지은',
            author: {
              id: 203,
              name: '박도현',
              role: 'Student',
              badge: '학생'
            },
            content:
              '곱의 미분법 공식 (u.v)\' = u\'v + uv\'을 사용하면 3줄 만에 바로 풀려요!',
            createdAt: hours(14)
          }
        ]
      }
    ]
  }

  // Default: Vietnamese (vi)
  return [
    {
      id: 1,
      author: {
        id: 101,
        name: 'Thầy Minh (Giáo viên)',
        role: 'Teacher',
        isTeacher: true,
        badge: 'Giáo viên bộ môn'
      },
      content:
        'Chúc mừng cả lớp đã hoàn thành bài thi! Nhìn chung phổ điểm khá đồng đều, các em xử lý tốt phần cơ bản và đại số. Tuy nhiên ở #Câu 12 và #Câu 15 – lỗi sai chủ yếu xuất phát từ việc vội vàng biến đổi mà quên đặt điều kiện xác định. Mọi người xem lại bài giải chi tiết nhé!',
      createdAt: days(1),
      replies: [
        {
          id: 11,
          commentId: 1,
          replyToAuthorName: 'Thầy Minh (Giáo viên)',
          author: {
            id: 201,
            name: 'Nguyễn Hoàng Nam',
            role: 'Student',
            badge: 'Học sinh'
          },
          content:
            'Dạ thưa thầy, #Câu 12 em bấm máy tính ra nghiệm nhưng quên loại nghiệm ngoại lai ạ 😭 Em cảm ơn thầy đã nhắc nhở!',
          createdAt: hours(20)
        },
        {
          id: 12,
          commentId: 1,
          replyToAuthorName: 'Nguyễn Hoàng Nam',
          author: {
            id: 101,
            name: 'Thầy Minh (Giáo viên)',
            role: 'Teacher',
            isTeacher: true,
            badge: 'Giáo viên bộ môn'
          },
          content:
            'Rút kinh nghiệm để bài thi chính thức không bị mất điểm oan là được em nhé! Cố gắng phát huy phong độ.',
          createdAt: hours(18)
        }
      ]
    },
    {
      id: 2,
      author: {
        id: 202,
        name: 'Trần Mai Anh',
        role: 'Student',
        badge: 'Học sinh'
      },
      content:
        'Cho em hỏi ở #Câu 8 có cách nào tính nhanh đạo hàm cấp 2 mà không cần khai triển hết hằng đẳng thức ra không ạ? Em làm tự luận bị dài quá suýt thiếu giờ.',
      createdAt: hours(15),
      taggedQuestion: 8,
      questionNumber: 8,
      replies: [
        {
          id: 21,
          commentId: 2,
          replyToAuthorName: 'Trần Mai Anh',
          author: {
            id: 203,
            name: 'Lê Quốc Bảo',
            role: 'Student',
            badge: 'Học sinh'
          },
          content:
            'Bạn dùng công thức đạo hàm hàm hợp (u.v)\' = u\'v + uv\' là ra luôn trong 3 dòng thôi á!',
          createdAt: hours(14)
        }
      ]
    }
  ]
}
