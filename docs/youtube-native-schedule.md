
# 英語ショートのYouTube予約

[配信受付のIssue #31](https://github.com/nomuonji/error-english/issues/31) に、認証されたリポジトリオーナーが1動画ずつコメントする。

```text
/aw-schedule aw-004-example 2027-01-08T20:00:00+09:00
/dopa-schedule dopa-002-example 2027-01-10T20:00:00+09:00
```

IDと日時は例。日時は実際の実行時点から5分以上先で、秒とタイムゾーン（日本なら `+09:00`）を明記する。アップロードや処理に時間がかかるため、余裕を持たせる。GitHub Actionsの定時起動ではなく、YouTube自身の予約公開。ドパ英語も予約はYouTubeのみで、Instagramは何もしない。旧投稿キューは停止したまま。

既存の権利・編集・メディア審査、作品単位の本人承認と審査済みMP4のSHA・Actions artifactが必要。配信時は既存の認証を使用し、動画のチャンネル・作品マーカー・SHAを確認してから、同じ非公開動画IDに日時を付ける。予約済みの別時刻は上書きしない。同じ日時の再実行は、該当する非公開動画を確認するだけで再投稿しない。

成功はYouTube上で該当IDが非公開かつ指定日時と一致したときだけ。AWは `SCHEDULE verified`、ドパ英語は `scheduled_verified` の受領記録を確認する。これは公開済みの意味ではない。受領がなければ、再試行の前にYouTube Studioで既存ID・日時と実行ログを照合する。別日時へ変更する場合はYouTube Studioで既存の予約を確認する。即時公開コマンドは予約済みの非公開動画を前倒ししない。

[YouTube APIのpublishAt仕様](https://developers.google.com/youtube/v3/docs/videos#status.publishAt)

AWとドパ英語のYouTube書込は同じ待ち行列で直列化します。両シリーズの作品・SHAマーカーを照合するので、同じMP4を別作品IDで再投入した場合は拒否します。Studioなどで書込直前に状態が変わったときも、YouTubeのETagによる条件付き更新を使い、競合エラーでは再試行しません。
