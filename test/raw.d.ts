// テストで、ファイルの中身を文字として読み込む（import x from "./file?raw"）ための型
declare module "*?raw" {
  const content: string;
  export default content;
}
