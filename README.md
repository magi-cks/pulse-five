# Pulse Five 리듬 플레이어

개인용·비상업용 리듬 게임입니다. 기본 5키는 `D F Space J K`이며, 레인 설정에서 7키도 선택할 수 있습니다. **연주 시작**을 눌러 데모를 플레이하거나 **음악 열기**에서 개인 음악 파일을 선택하세요. 음악과 채보 파일은 현재 브라우저에서 읽고 처리합니다.

## 실행

Chrome 또는 Edge에서 `index.html`을 열면 바로 실행됩니다. GitHub Pages에서도 같은 화면이 실행되며 서버와 패키지 설치가 필요 없습니다.

**음악 열기**에서 MP3를 선택하면 **자동 분석**으로 채보가 생성됩니다. 시작 화면에서 탭과 롱노트 개수를 확인하고 **연주 시작**을 누르세요. 저장해 둔 채보를 열었다면 채보 설정을 **자동 분석**으로 바꿔 새 채보를 연주할 수 있습니다.

터치 화면에서는 하단 버튼을 누른 채 옆으로 훑어 여러 레인을 연속 입력할 수 있습니다.

## 양엄지 연주와 롱노트

기본 **양엄지** 모드에서는 왼쪽 D·F와 오른쪽 J·K를 각 엄지가 맡습니다. 7키에서는 S와 L도 각 손에 포함됩니다. 한쪽 엄지로 롱노트를 잡는 동안 다른 손으로 연주할 수 있게 다음 음을 옮깁니다. 가운데 스페이스바는 양손 중 하나로 잡을 수 있으며, 어느 쪽이 유리한지는 직접 찾아보세요.

같은 엄지로 다음 버튼까지 움직일 시간도 고려합니다. 두 손 모두 쓸 수 없는 순간의 추가 음은 재생용 채보에서 생략합니다. 불러오거나 직접 수정한 채보는 원본을 보존하며 **여러 손가락** 모드에서 원래 위치 그대로 연주할 수 있습니다.

롱노트 안의 가로선은 박자 경계입니다. 한 박을 채울 때마다 한 번 판정하며 4박을 유지하면 최대 4콤보입니다. 시작과 끝에는 별도 콤보를 더하지 않습니다. 중간에 떼면 해당 박을 놓치지만 다시 누른 뒤 온전히 유지한 박은 인정됩니다. 자동 분석은 해당 구간의 추정 박자에 가장 가까운 정수로 길이를 계산하며 짧은 롱노트도 최소 한 박으로 셉니다.

두 손가락과 여러 손가락 연주를 구분하는 [프로젝트 세카이 제작진 인터뷰](https://media.colorfulpalette.co.jp/n/nf36e1946d71b?hl=en)와 [StepMania의 롱노트 콤보 설정](https://github.com/stepmania/stepmania/wiki/Timing-Segments#tickcount)을 참고했습니다.

## 자동 채보의 기준

- **타이밍**은 주파수별 소리의 변화로 음의 시작점을 찾고, 구간마다 반복되는 박자와 강세를 비교해 정합니다. 박자 사이에 들어온 음도 실제 시작 시각을 유지합니다.
- **롱노트**는 여러 음을 함께 추적해 만듭니다. 짧은 떨림이나 반주가 끼더라도 같은 높이의 음이 이어지는지 확인합니다. 보컬과 반주가 겹친 곳에서는 다른 악기를 따라가거나 끝을 잘못 잡을 수 있습니다.
- **레인**은 음이 높아지면 오른쪽, 낮아지면 왼쪽을 우선합니다. 빠른 구간에서는 긴 이동을 줄입니다. 양엄지 모드에서는 난이도를 높여도 두 손가락으로 연주할 수 있도록 배치합니다. 여러 손가락 모드의 어려움에서는 최대 세 손가락을 사용합니다.

설계에는 [librosa의 음 시작점 감지](https://github.com/librosa/librosa/blob/main/librosa/onset.py)와 [박자 추적](https://github.com/librosa/librosa/blob/main/librosa/beat.py), [Spotify Basic Pitch의 음 길이 판별](https://github.com/spotify/basic-pitch-ts/blob/main/src/toMidi.ts), [Dance Dance Convolution의 타이밍과 배치 분리](https://github.com/chrisdonahue/ddc)를 참고했습니다. 실제 분석은 브라우저에서 자체 JavaScript 코드로 수행합니다. 외부 모델이나 음원 업로드가 필요 없습니다.

개발 환경에서는 `node tests/chart.test.cjs`로 지속음과 반주, 무음, 반복 선율, 난이도별 동시 입력과 채보 내보내기를 검증할 수 있습니다.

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
