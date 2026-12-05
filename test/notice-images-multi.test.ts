import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { MAX_IMAGES_PER_NOTICE as MAX, tooManyImagesMessage, uploadResultMessage } from "../src/features/notices/images";
import { clearDb, loginCookie, makeFamily, makeGuardian, testApp } from "./helpers";

beforeEach(clearDb);

async function scriptOfNewNotice() {
  const cookie = await loginCookie(await makeGuardian(await makeFamily("たいら"), "sewanin"));
  const page = await (await testApp().request("/notices/new", { headers: { cookie } }, env)).text();
  const start = page.indexOf("<script>", page.indexOf("data-notice-image-upload")) + "<script>".length;
  return { page, code: page.slice(start, page.indexOf("</script>", start)) };
}

describe("選んだ枚数の確かめ", () => {
  it("本文の画像と選んだ写真の合計が 5 枚までなら、エラーにしない", () => {
    expect(tooManyImagesMessage(0, 5, MAX)).toBeNull();
    expect(tooManyImagesMessage(3, 2, MAX)).toBeNull();
  });

  it("合計が 5 枚を超えるときは、何枚選んだか、どれも載せていないこと、何枚以内で選び直すかを出す", () => {
    expect(tooManyImagesMessage(0, 6, MAX)).toBe(
      "6 枚選びましたが、画像は 1 つのお知らせに 5 枚までです。どの画像も載せていません。5 枚以内で選び直してください。",
    );
    expect(tooManyImagesMessage(3, 3, MAX)).toBe(
      "3 枚選びましたが、画像は 1 つのお知らせに 5 枚までです。どの画像も載せていません。本文にもう 3 枚あるので、あと 2 枚以内で選び直してください。",
    );
  });

  it("本文にもう 5 枚あるときは、本文の画像を消すよう案内する", () => {
    expect(tooManyImagesMessage(5, 1, MAX)).toBe(
      "1 枚選びましたが、画像は 1 つのお知らせに 5 枚までです。どの画像も載せていません。本文にもう 5 枚あるので、本文の画像を消してから選んでください。",
    );
  });

  it("案内の文に「送る」を使わない（分かりにくいため）", () => {
    expect(tooManyImagesMessage(0, 6, MAX)).not.toContain("送");
    expect(uploadResultMessage(3, 1)).not.toContain("送");
  });
});

describe("送ったあとの案内", () => {
  it("全部送れたら、入れた枚数を出す", () => {
    expect(uploadResultMessage(1, 0)).toBe("本文に画像を 1 枚入れました。投稿（保存）すると載ります。");
    expect(uploadResultMessage(3, 0)).toBe("本文に画像を 3 枚入れました。投稿（保存）すると載ります。");
  });

  it("一部が送れなかったら、送れた分は入れたことと、送れなかった枚数を出す", () => {
    expect(uploadResultMessage(3, 1)).toBe(
      "3 枚のうち 1 枚は載せられませんでした（ほかの 2 枚は本文に入れました）。× の付いた画像を、電波のよいところでもう一度選ぶか、別の画像を選んでください。",
    );
  });

  it("全部送れなかったら、入れていないことを出す", () => {
    expect(uploadResultMessage(1, 1)).toBe("この画像は載せられませんでした。電波のよいところでもう一度選ぶか、別の画像を選んでください。");
    expect(uploadResultMessage(2, 2)).toBe("選んだ 2 枚とも載せられませんでした。電波のよいところでもう一度選ぶか、別の画像を選んでください。");
  });
});

describe("お知らせの入力画面の「画像を載せる」の欄", () => {
  it("写真を何枚も選べる", async () => {
    const { page } = await scriptOfNewNotice();
    expect(page).toContain('<input type="file" accept="image/*" multiple=""/>');
  });

  it("ブラウザの「選択されていません」を出さず、アプリのボタン「画像を載せる」だけを出す（キーボードで選んだときは枠を出す）", async () => {
    const { page } = await scriptOfNewNotice();
    expect(page).toMatch(/<label class="button secondary pick-images">画像を載せる<input type="file"/);
    expect(page).toMatch(/\.pick-images input\[type=file\] \{[^}]*opacity: 0/);
    expect(page).toMatch(/\.pick-images:has\(input:focus-visible\) \{[^}]*outline: 2px solid var\(--main\)/);
  });

  it("選んだ写真を並べる場所がある（はじめは隠す）", async () => {
    const { page } = await scriptOfNewNotice();
    expect(page).toContain('<ul class="picked-images" hidden=""></ul>');
  });

  it("スクリプトは、画面の確かめと案内に、テストしたものと同じ関数を使う", async () => {
    const { code } = await scriptOfNewNotice();
    expect(code).toContain(tooManyImagesMessage.toString());
    expect(code).toContain(uploadResultMessage.toString());
    expect(code).toContain("input.files");
    expect(() => new Function(code)).not.toThrow();
  });

  it("選んだ写真を全部、小さな画像とファイル名で並べ、送れたものに緑の ✓、送れなかったものに赤の × を付ける", async () => {
    const { page, code } = await scriptOfNewNotice();
    expect(code).toContain("URL.createObjectURL(file)");
    expect(code).toContain("file.name");
    expect(code).toContain('"mark ok"');
    expect(code).toContain('"✓"');
    expect(code).toContain('"mark ng"');
    expect(code).toContain('"×"');
    expect(page).toMatch(/\.picked-images \.mark\.ok \{[^}]*color: var\(--main\)/);
    expect(page).toMatch(/\.picked-images \.mark\.ng \{[^}]*color: var\(--warn\)/);
  });

  it("5 枚を超えたときは、選んだ写真を全部並べて × を付け、エラーの文を赤い太字で出す", async () => {
    const { code } = await scriptOfNewNotice();
    expect(code).toMatch(/if \(tooMany\) \{\s*showPicked\(files\)\.forEach\(failMark\);\s*showMessage\(tooMany, true\);\s*return;/);
    expect(code).toContain('msg.className = isError ? "msg error" : "msg muted"');
  });

  it("一部でも載せられなかったときの文も、赤い太字で出す", async () => {
    const { code } = await scriptOfNewNotice();
    expect(code).toContain("showMessage(uploadResultMessage(files.length, failed), failed > 0)");
  });

  it("読み上げの文に「送る」を使わない", async () => {
    const { code } = await scriptOfNewNotice();
    expect(code).not.toMatch(/aria-label", "[^"]*送/);
  });
});
