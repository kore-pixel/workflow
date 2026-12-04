// 여기에 Azure 앱 등록의 "애플리케이션(클라이언트) ID"를 넣으면
// 폰/탭 어디서 열어도 설정 화면에서 따로 입력할 필요가 없어요.
// 비워 두면 앱의 [설정] 탭에서 직접 입력할 수 있어요.
// (클라이언트 ID는 비밀번호가 아니라서 공개 저장소에 올려도 괜찮아요.)
window.PLANNER_CONFIG = {
  clientId: "",
  todoListName: "플래너",  // Microsoft To Do에 만들어질 목록 이름
  pushApiUrl: ""            // Cloudflare Worker 주소 (배포 후 입력)
};
