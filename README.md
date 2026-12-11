# 냉장고 셰프

냉장고 사진 한 장으로 지금 만들 수 있는 요리를 찾아 주는 앱이에요.

- 웹: https://rnjsgusdnr207.github.io/fridge-chef/
- 개인정보처리방침: [privacy.html](privacy.html)

## 파일

| 파일 | 하는 일 |
|---|---|
| `index.html` | 앱 화면 전부 (한 파일) |
| `api/recognize.js` | 사진 인식 서버. AI 키를 서버에만 두고 사진을 대신 AI에 보내요 (Vercel 함수) |
| `privacy.html` | 개인정보처리방침 (스토어 등록에 필요) |
| `manifest.webmanifest`, `sw.js`, 아이콘 | 홈 화면 설치(PWA)와 오프라인 열기 |

## 사진 인식 서버 켜기 (Vercel, 무료)

1. https://vercel.com 에서 **Continue with GitHub**로 가입해요.
2. **Add New → Project** → `fridge-chef` 저장소 **Import**.
3. 설정은 그대로 두고 **Environment Variables**에 추가해요.
   - `GEMINI_API_KEY` = 구글 AI Studio에서 복사한 키
4. **Deploy**를 눌러요. 끝나면 `https://fridge-chef.vercel.app` 같은 주소가 생겨요.
5. 앱 설정의 **연결 테스트**에서 ✅가 뜨면 끝이에요.

주소가 `fridge-chef.vercel.app`이 아니면 앱 설정의 **서버 주소 바꾸기**에 `https://(주소)/api/recognize`를 넣거나, 코드의 `DEFAULT_SERVER`를 바꿔요.

### 선택 환경 변수

| 이름 | 뜻 |
|---|---|
| `AI_PROVIDER` | `gemini`(기본) 또는 `claude` |
| `ANTHROPIC_API_KEY` | Claude를 쓸 때 |
| `DAILY_LIMIT` | 같은 IP가 하루에 보낼 수 있는 사진 수 (기본 60) |
| `ALLOWED_ORIGINS` | 요청을 받을 추가 주소 (쉼표로 구분) |

키는 저장소 코드에 절대 넣지 말고 Vercel 환경 변수에만 넣어요.
