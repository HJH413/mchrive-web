export const menus={
  "home": [
    "홈",
    {
      "date": "날짜 선택",
      "appointment": "보스 일정 등록",
      "calendar": "Google 일정 등록"
    }
  ],
  "huntingJournal": [
    "사냥",
    {
      "hunt": "사냥 구간 저장"
    }
  ],
  "skillJournal": [
    "스킬",
    {
      "compare": "비교 기간 적용"
    }
  ],
  "bosses": [
    "보스",
    {
      "fight": "전투 기록 저장",
      "settle": "정산 내역 저장"
    }
  ],
  "culvert": [
    "수로",
    {
      "culvertSync": "수로 조회 성공"
    }
  ],
  "assets": [
    "메소·조각",
    {
      "asset": "자산 기록 갱신"
    }
  ],
  "growth": [
    "육성",
    {
      "growthTool": "육성 도구 조작"
    }
  ],
  "calculators": [
    "계산기",
    {
      "split": "분배금 입력",
      "mvp": "MVP 입력"
    }
  ],
  "character": [
    "계정",
    {
      "sync": "캐릭터 목록 갱신",
      "key": "키 추가"
    }
  ],
  "settings": [
    "설정",
    {
      "backup": "수동 백업",
      "automatic": "자동 백업"
    }
  ],
  "capture": [
    "화면 공유",
    {
      "share": "공유 시작"
    }
  ]
};
export const codes=new Set(Object.keys(menus).flatMap(k=>['v_'+k,'s_'+k,...Object.keys(menus[k][1])]));
