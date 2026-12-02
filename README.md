# Pulse Five 리듬 플레이어

개인용·비상업용 리듬 게임입니다. 기본 5키는 `D F Space J K`이며, 레인 설정에서 7키도 선택할 수 있습니다. **연주 시작**을 눌러 데모를 플레이하거나 **음악 열기**에서 개인 음악 파일을 선택하세요. 음악과 채보 파일은 현재 브라우저에서 읽고 처리합니다.

## 실행

Chrome 또는 Edge에서 `index.html`을 열면 바로 실행됩니다. GitHub Pages에서도 같은 화면이 실행되며 서버와 패키지 설치가 필요 없습니다.

## 채보 검토와 편집

1. **음악 열기**로 음악을 불러온 뒤 **채보 검토·편집**을 엽니다.
2. **음악 재생** 또는 **선택 구간 듣기**로 음악과 노트 시작음을 비교합니다. 주황색 표시는 감지된 소리 시작점입니다.
3. 타임라인의 노트를 선택하고 시작 위치를 밀리초 단위로 바꾼 뒤 **선택 노트 수정**을 누릅니다. 재생 위치를 입력하거나 가까운 감지 지점으로 옮길 수도 있습니다. 필요에 따라 레인 변경, 노트 추가·삭제, 실행 취소를 사용하세요.
4. **수정 채보 적용** 후 **연주 시작**을 누릅니다. 다음에도 사용하려면 **채보 JSON 저장**으로 파일을 다운로드하고, 같은 음악을 불러온 뒤 **채보 JSON 열기**로 다시 엽니다.

## GitHub Pages 연결

`Browser` 폴더를 독립 저장소로 사용합니다. `index.html`과 `.github/workflows/pages.yml`이 저장소 루트에 있어야 합니다.

1. GitHub 저장소의 `main` 브랜치에 웹앱 파일과 워크플로를 푸시합니다.
2. 저장소의 **Settings → Pages → Build and deployment**에서 **Source**를 **GitHub Actions**로 선택합니다.
3. **Actions → Deploy Pulse Five to GitHub Pages → Run workflow**에서 `main`을 실행합니다. 완료된 실행의 `github-pages` 배포 링크로 웹앱을 엽니다. 이후 `main`의 앱 파일 변경 사항은 자동 배포됩니다.

일반 GitHub Pages 사이트는 공개 주소로 열립니다. 배포 워크플로는 `index.html`, `style.css`, `chart.js`, `editor.js`, `game.js`를 사이트 파일로 게시합니다. [GitHub Pages 설정 문서](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
