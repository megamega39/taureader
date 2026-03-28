# TauRead
unicode 動画音声再生可能なleeyesを作りたくてこのアプリを作ってます
高速化軽量化を重要視している



## 技術スタック

- **フロントエンド**: React 19 + TypeScript + Vite 7
- **バックエンド**: Tauri 2 (Rust)
- **状態管理**: Zustand 5 (17ストア)
- **仮想スクロール**: @tanstack/react-virtual
- **アイコン**: lucide-react + Windows SHGetFileInfo (システムアイコン)
- **多言語**: 19言語対応 (日本語プライマリ、動的ロード)

## プロジェクト構造

```
src/                    # React フロントエンド
  components/           # UIコンポーネント (31ファイル)
  stores/               # Zustand ストア (17ファイル)
  hooks/                # カスタムフック (11ファイル)
  services/             # API層 (Tauri IPC ラッパー)
  i18n/                 # 翻訳ファイル
  workers/              # Web Worker (ソート、画像デコード)
  styles/               # CSS変数
src-tauri/              # Rust バックエンド
  src/
    commands/           # Tauri コマンド (fs, media, archive)
    archive.rs          # ZIP/7z/RAR 書庫処理
    archive_cache.rs    # 書庫データキャッシュ (Arc<Vec<u8>>)
    extraction_queue.rs # 重複抽出防止キュー
    protocol.rs         # カスタムプロトコル (tra://)
    win_shell.rs        # Windows Shell API (アイコン、サムネイル)
    thumbnails.rs       # サムネイル生成
    db.rs               # SQLite (ファイルインデックス)
    network.rs          # ネットワークリソース
```

## 主要機能

- **画像ビューア**: 単ページ/見開き表示、ズーム、左右綴じ切替
- **書庫対応**: ZIP, 7z, RAR, CBZ, CBR をフォルダのように展開・閲覧
- **動画再生**: H.264対応、非対応コーデックはFFmpegでトランスコード
- **ツリーナビゲーション**: Windows標準アイコン表示、お気に入り登録
- **本棚機能**: カテゴリ分けで書庫・フォルダを管理
- **ファイル操作**: リネーム(インライン)、削除(ゴミ箱)、フォルダ作成
- **キーボードショートカット**: カスタマイズ可能、Leeyes互換キー配置

## 開発コマンド

```bash
npm run tauri dev      # 開発サーバー起動
npm run build          # フロントエンドビルド
npx tsc --noEmit       # TypeScript型チェック
cargo check            # Rustコンパイルチェック (src-tauri/)
```

## アーキテクチャ上の注意点

- **プロトコルハンドラ**: メディアは `tra://` カスタムプロトコル経由で配信。`protocol.rs` の `handle_request` がエントリポイント
- **書庫キャッシュ**: `Arc<Vec<u8>>` でデータコピーを回避。`ExtractionQueue` で同一ファイルの重複抽出を防止
- **ストア間連携**: `viewerStore.ts` の subscriber パターンで navigation → tree → media を同期。entries 変更時のツリー更新は pathChanged 時のみ
- **FolderContextMenu**: 閉じるリスナーは `setTimeout(0)` + mousedown/click/contextmenu の3イベント。この実装を変更するとメニューが即閉じするバグが発生するため注意
- **FFmpeg**: sidecar として `src-tauri/binaries/ffmpeg-x86_64-pc-windows-msvc.exe` に配置。.gitignore で除外済み

## 既知の問題

- HEVC動画はFFmpegトランスコード時に変換待ちが発生



