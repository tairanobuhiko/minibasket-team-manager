import { Hono } from "hono";
import type { AppEnv } from "../../env";

/** システムの中から開ける手順書。PDF は npm run docs:pdf が public/manuals/ に置く */
export const MANUALS = {
  parent: { file: "parent.pdf", title: "保護者向け手順書" },
  sewanin: { file: "sewanin.pdf", title: "運用手順書" },
} as const;

type Manual = (typeof MANUALS)[keyof typeof MANUALS];

/** 新しいタブで開く（ホーム画面から開いたときは戻るボタンがないので、同じ画面で開くと戻れなくなる） */
export function ManualLink(props: { manual: Manual }) {
  const m = props.manual;
  return (
    <a href={`/manuals/${m.file}`} class="button secondary" target="_blank" rel="noopener">
      {m.title}を開く
    </a>
  );
}

/** だれが開けるかは app.tsx の並び（ログイン前、世話人だけ）で決める */
export const manualRoutes = new Hono<AppEnv>();

for (const m of Object.values(MANUALS)) {
  manualRoutes.get(`/manuals/${m.file}`, async (c) => {
    const res = await c.env.ASSETS.fetch(new URL(`/manuals/${m.file}`, c.req.url));
    if (!res.ok) return c.notFound();
    return new Response(res.body, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(`${m.title}.pdf`)}`,
        // 運用手順書は世話人だけが開けるので、途中の経路に残さない
        "cache-control": "private, no-cache",
      },
    });
  });
}
