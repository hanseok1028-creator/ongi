/** 오프라인 중 세계관에서 벌어지는 사건 로그 템플릿 (결정적 선택용) */
export const PROACTIVE_OFFLINE_EVENTS: Record<string, { title: string; description: string }[]> = {
  academy: [
    { title: '방과 후 체육관 연습', description: '체육대회 계주 연습이 있었다. 서윤과 도현이 또 티격태격했다.' },
    { title: '축제 준비 위원회 회의', description: '무대 장치 담당이 정해지지 않아 회의가 길어졌다.' },
    { title: '도서관 열람실 자리 다툼', description: '창가 자리를 두고 서윤과 3학년 선배가 신경전을 벌였다.' },
  ],
  fantasy: [
    { title: '북쪽 유적 봉인 경고', description: '마탑의 감지 마법이 다시 울렸다. 균열이 조금 더 벌어졌다.' },
    { title: '기사단 순찰 강화', description: '카이렌이 국경 초소에 병력을 두 배로 늘렸다.' },
    { title: '마탑 도서관 폐쇄', description: '고대 주문서가 사라진 사건으로 도서관이 임시 폐쇄되었다.' },
  ],
  romance: [
    { title: '라디오 「새벽 두 시」 방송', description: '유진이 익명 사연을 읽다가 한 문장을 두 번 읽었다.' },
    { title: '카페 신메뉴 출시', description: '비 오는 날 한정 메뉴가 나왔다. 유진이 창가 자리 손님 몫으로 하나 남겨 두었다.' },
  ],
  scifi: [
    { title: '3번 구역 산소 농도 재점검', description: '세라가 야간 점검을 마쳤다. 원인 불명의 수치가 다시 기록되었다.' },
    { title: '정거장 궤도 미세 조정', description: '오르페우스가 예정보다 0.4초 늦게 궤도를 수정했다.' },
  ],
  modern: [
    { title: '골목 벼룩시장 개장', description: '주말 한정 벼룩시장이 열렸다. 사람들로 골목이 북적였다.' },
    { title: '동네 카페 라이브 공연', description: '작은 라이브 공연이 열려 밤늦게까지 음악이 흘렀다.' },
  ],
  default: [
    { title: '세계관의 하루가 지나갔다', description: '당신이 없는 동안 세계에도 크고 작은 일들이 있었다.' },
  ],
};
