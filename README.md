# 현장 보드판

## GitHub Pages 배포
1. GitHub에서 새 공개 저장소를 만든다 (예: board).
2. 이 압축 파일을 풀고, 폴더가 아닌 내부 파일을 저장소 루트에 업로드한다.
3. Settings > Pages > Build and deployment에서 Deploy from a branch, main, / (root)를 선택하고 Save 한다.
4. GitHub가 안내하는 HTTPS 주소를 iPhone Safari에서 열고 공유 > 홈 화면에 추가를 선택한다.

## 알아두기
- 카메라와 파일은 기기의 브라우저에서 처리하며 서버로 전송하지 않는다.
- 사진함은 브라우저의 IndexedDB에 보관한다. 다른 사이트 주소와 자동 동기화되지 않는다.
- 웹앱을 공개하므로 실제 공사명, 공사구간, 측점번호, 공유 코드는 기본값에서 제거했다.
- 합성 전 사진은 긴 변 최대 2048px JPEG로 보관한다. 기존 EXIF/GPS 메타데이터는 보존하지 않는다.
- Safari 실기기에서 카메라 및 사진 저장 기능은 별도 검증이 필요하다.
