import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { google } from 'googleapis';

const METRICS = [
  'views',
  'engagedViews',
  'estimatedMinutesWatched',
  'averageViewDuration',
  'averageViewPercentage',
  'likes',
  'comments',
  'shares',
  'subscribersGained',
  'subscribersLost',
].join(',');

function jstDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return value.year + '-' + value.month + '-' + value.day;
}

function shiftDate(date: string, days: number): string {
  const value = new Date(date + 'T12:00:00.000Z');
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function rowsFrom(response: any): { headers: string[]; rows: Record<string, unknown>[] } {
  const headers = (response?.data?.columnHeaders ?? []).map((column: any) => column.name);
  const rows = (response?.data?.rows ?? []).map((row: unknown[]) =>
    Object.fromEntries(headers.map((header: string, index: number) => [header, row[index]])),
  );
  return { headers, rows };
}

function safeError(error: any): string {
  const message =
    error?.response?.data?.error?.message ??
    error?.response?.data?.error_description ??
    error?.message ??
    String(error);
  return String(message).replace(/\s+/g, ' ').slice(0, 800);
}

function readPublishedVideos(): Array<{
  videoId: string;
  publishedAt: string;
  requestFile: string;
  clipId?: string;
  source?: 'youtube-upload-markers';
  title?: string;
  description?: string;
  assetName?: string;
  pattern?: string;
  formatId?: string;
  experimentId?: string;
  scriptId?: string;
  summary?: string;
}> {
  const queueDir = path.resolve('publish-queue/published');
  const logFile = path.join(queueDir, 'log.json');
  if (!fs.existsSync(logFile)) return [];

  const log = JSON.parse(fs.readFileSync(logFile, 'utf8')) as Array<any>;
  const requestByFile = new Map<string, any>();

  for (const file of fs.readdirSync(queueDir).filter((name) => name.endsWith('.request.json'))) {
    try {
      requestByFile.set(file, JSON.parse(fs.readFileSync(path.join(queueDir, file), 'utf8')));
    } catch {
      // A malformed historical request must not block analytics collection.
    }
  }

  return log
    .filter((entry) => typeof entry.youtubeVideoId === 'string' && typeof entry.publishedAt === 'string')
    .map((entry) => {
      const request = requestByFile.get(entry.file) ?? {};
      const scriptFile = typeof request.script === 'string' && /^[A-Za-z0-9._-]+\.json$/.test(request.script)
        ? request.script.replace(/\.json$/, '.script.json')
        : undefined;
      let script: any = {};
      if (scriptFile) {
        try {
          script = JSON.parse(fs.readFileSync(path.join(queueDir, scriptFile), 'utf8'));
        } catch {
          // Historical entries may predate the structured script archive.
        }
      }
      return {
        videoId: entry.youtubeVideoId,
        publishedAt: entry.publishedAt,
        requestFile: entry.file,
        title: typeof request.title === 'string' ? request.title : undefined,
        description: typeof request.description === 'string' ? request.description : undefined,
        assetName: typeof entry.assetName === 'string' ? entry.assetName : undefined,
        pattern: typeof request.pattern === 'string' ? request.pattern : (typeof script.pattern === 'string' ? script.pattern : undefined),
        formatId: typeof request.formatId === 'string' ? request.formatId : (typeof script.formatId === 'string' ? script.formatId : undefined),
        experimentId: typeof request.experimentId === 'string' ? request.experimentId : (typeof script.experimentId === 'string' ? script.experimentId : undefined),
        scriptId: typeof script.id === 'string' ? script.id : undefined,
        summary: typeof script.summary === 'string' ? script.summary : undefined,
      };
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

// Read-only discovery: use the same markers the existing delivery workflow writes.
// These are observational metadata, NOT a publication receipt or permission.
function annotatedUpload(item: any): Awaited<ReturnType<typeof readPublishedVideos>>[number] | null {
  if (item.status?.privacyStatus !== 'public' || !/^[A-Za-z0-9_-]{11}$/.test(item.id ?? '')) return null;
  const description = item.snippet?.description ?? '';
  const lines = description.split(/\r?\n/);
  const clips = lines.filter((line: string) => /^AW-CLIP:aw-[0-9]{3}-[a-z0-9-]+$/.test(line));
  const digests = lines.filter((line: string) => /^AW-SHA256:[a-f0-9]{64}$/.test(line));
  const publishedAt = item.snippet?.publishedAt;
  if (clips.length !== 1 || digests.length !== 1 || typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))) return null;
  return {
    videoId: item.id, publishedAt, requestFile: '',
    title: item.snippet?.title, clipId: clips[0].slice('AW-CLIP:'.length),
    source: 'youtube-upload-markers',
  };
}

function selfTest() {
  const valid = { id: '4miLcikfNWU', status: { privacyStatus: 'public' }, snippet: {
    publishedAt: '2026-12-07T20:03:48Z', title: 'episode', description: 'text\nAW-CLIP:aw-002-tokyo-2026-addison\nAW-SHA256:' + 'a'.repeat(64),
  }};
  assert.equal(annotatedUpload(valid)?.clipId, 'aw-002-tokyo-2026-addison');
  assert.equal(annotatedUpload({ ...valid, status: { privacyStatus: 'private' } }), null);
  assert.equal(annotatedUpload({ ...valid, snippet: { ...valid.snippet, description: 'ordinary legacy upload' } }), null);
  assert.equal(annotatedUpload({ ...valid, snippet: { ...valid.snippet, description: valid.snippet.description + '\nAW-CLIP:aw-003-other' } }), null);
  assert.equal(annotatedUpload({ ...valid, snippet: { ...valid.snippet, description: 'AW-CLIP:aw-002-tokyo-2026-addison\nAW-SHA256:invalid' } }), null);
  assert.equal(annotatedUpload({ ...valid, snippet: { ...valid.snippet, publishedAt: 'invalid' } }), null);
  console.log('Annotated upload marker regression checks passed.');
}

async function main() {
  if (process.argv.includes('--test-discovery')) { selfTest(); return; }
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
  const refreshToken = process.env.YOUTUBE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Missing one or more required YouTube OAuth secrets.');
  }

  const auth = new google.auth.OAuth2(
    clientId,
    clientSecret,
    'https://developers.google.com/oauthplayground',
  );
  auth.setCredentials({ refresh_token: refreshToken });

  // A successful report query is the actual scope check; the token itself is never logged.
  const analytics = google.youtubeAnalytics({ version: 'v2', auth });
  const endDate = shiftDate(jstDate(), -3); // YouTube reporting data can lag; do not treat partial days as final.
  const startDate = shiftDate(endDate, -27);
  const now = new Date().toISOString();

  const channelResponse = await analytics.reports.query({
    ids: 'channel==MINE',
    startDate,
    endDate,
    metrics: METRICS,
    dimensions: 'day',
    sort: 'day',
    maxResults: 100,
  });

  const videoResponse = await analytics.reports.query({
    ids: 'channel==MINE',
    startDate,
    endDate,
    metrics: METRICS,
    dimensions: 'video',
    sort: '-views',
    maxResults: 200,
  });

  const channel = rowsFrom(channelResponse);
  const videoReport = rowsFrom(videoResponse);
  const legacyPublishedVideos = readPublishedVideos();
  const youtube = google.youtube({ version: 'v3', auth });
  let annotatedVideos: ReturnType<typeof readPublishedVideos> = [];
  let annotatedWorldDiscovery: Record<string, unknown>;
  try {
    const channels = await youtube.channels.list({ part: ['contentDetails'], mine: true });
    const uploads = channels.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads || channels.data.items?.length !== 1) throw new Error('Cannot resolve a unique authenticated uploads playlist');
    const playlist = await youtube.playlistItems.list({ part: ['contentDetails'], playlistId: uploads, maxResults: 50 });
    const ids = [...new Set((playlist.data.items ?? []).map(item => item.contentDetails?.videoId).filter((id): id is string => typeof id === 'string'))];
    const response = ids.length ? await youtube.videos.list({ part: ['snippet', 'status'], id: ids, maxResults: 50 }) : null;
    annotatedVideos = (response?.data.items ?? []).map(annotatedUpload).filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    annotatedWorldDiscovery = { status: 'ok', inspectedUploadCount: ids.length, matchedPublicCount: annotatedVideos.length, scope: 'latest 50 authenticated uploads; exact delivery markers; not publication authorization', hasOlderUploads: Boolean(playlist.data.nextPageToken) };
  } catch (error) {
    annotatedWorldDiscovery = { status: 'unavailable', error: safeError(error) };
  }
  const publishedVideos = [...new Map([...legacyPublishedVideos, ...annotatedVideos].map(video => [video.videoId, video])).values()]
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const metadataById = new Map<string, (typeof publishedVideos)[number]>(
    publishedVideos.map((video) => [video.videoId, video] as const),
  );

  const topVideoIds = videoReport.rows
    .map((row) => String(row.video ?? ''))
    .filter(Boolean)
    .slice(0, 5);
  const retentionIds = [...new Set([
    ...annotatedVideos.slice(0, 10).map(video => video.videoId),
    ...topVideoIds,
    ...publishedVideos.slice(0, 10).map((video) => video.videoId),
  ])].slice(0, 15);

  const retention: Array<Record<string, unknown>> = [];
  for (const videoId of retentionIds) {
    try {
      const response = await analytics.reports.query({
        ids: 'channel==MINE',
        startDate,
        endDate,
        dimensions: 'elapsedVideoTimeRatio',
        metrics: 'audienceWatchRatio,relativeRetentionPerformance',
        filters: 'video==' + videoId,
        maxResults: 200,
      });
      retention.push({
        videoId,
        metadata: metadataById.get(videoId) ?? null,
        ...rowsFrom(response),
      });
    } catch (error) {
      retention.push({
        videoId,
        metadata: metadataById.get(videoId) ?? null,
        error: safeError(error),
      });
    }
  }

  // Distribution diagnostics (added 2026-11-17). Almost every Short gets ~1 view, so the
  // first question is not "which format wins" but "does YouTube serve these in the Shorts
  // feed at all". Traffic source and creator content type answer that directly.
  async function optionalQuery(params: Record<string, unknown>) {
    try {
      return rowsFrom(await analytics.reports.query({ ids: 'channel==MINE', startDate, endDate, ...params } as any));
    } catch (error) {
      return { headers: [], rows: [], error: safeError(error) };
    }
  }
  const trafficSources = await optionalQuery({
    dimensions: 'insightTrafficSourceType',
    metrics: 'views,engagedViews,estimatedMinutesWatched',
    sort: '-views',
  });
  const contentTypes = await optionalQuery({
    dimensions: 'creatorContentType',
    metrics: 'views,engagedViews,averageViewDuration',
  });
  const recentTraffic: Array<Record<string, unknown>> = [];
  // Keep the current series ahead of retired queue entries; fall back to observed
  // report IDs when the authenticated uploads discovery is unavailable.
  const diagnosticIds = [...new Set([
    ...annotatedVideos.slice(0, 10).map(video => video.videoId),
    ...topVideoIds,
    ...publishedVideos.slice(0, 10).map(video => video.videoId),
  ])].slice(0, 15);
  for (const videoId of diagnosticIds) {
    const video = metadataById.get(videoId);
    recentTraffic.push({
      videoId,
      publishedAt: video?.publishedAt ?? null,
      clipId: video?.clipId ?? null,
      pattern: video?.pattern ?? null,
      ...(await optionalQuery({
        dimensions: 'insightTrafficSourceType',
        metrics: 'views,engagedViews',
        filters: 'video==' + videoId,
      })),
    });
  }
  const episodeDaily = [];
  for (const video of annotatedVideos.slice(0, 10)) {
    episodeDaily.push({
      videoId: video.videoId, clipId: video.clipId, publishedAt: video.publishedAt,
      note: 'API calendar-day rows, not exact elapsed 24h/72h/7d windows; missing rows are not zero.',
      ...(await optionalQuery({ dimensions: 'day', metrics: METRICS, filters: 'video==' + video.videoId, sort: 'day', maxResults: 100 })),
    });
  }
  // Public video state (duration, privacy, made-for-kids). Needs a youtube.readonly-capable
  // token; with an upload-only token this records the error and moves on.
  let videoStatus: Record<string, unknown> = {};
  try {
    const ids = diagnosticIds;
    const response = ids.length
      ? await youtube.videos.list({ id: ids, part: ['status', 'contentDetails', 'statistics'], maxResults: 50 })
      : null;
    videoStatus = {
      items: (response?.data.items ?? []).map((item: any) => ({
        videoId: item.id,
        privacyStatus: item.status?.privacyStatus,
        uploadStatus: item.status?.uploadStatus,
        madeForKids: item.status?.madeForKids,
        duration: item.contentDetails?.duration,
        definition: item.contentDetails?.definition,
        regionRestriction: item.contentDetails?.regionRestriction ?? null,
        viewCount: item.statistics?.viewCount,
      })),
    };
  } catch (error) {
    videoStatus = { error: safeError(error) };
  }

  const snapshot = {
    schemaVersion: 2,
    collectedAt: now,
    timezone: 'Asia/Tokyo',
    channelQuery: 'channel==MINE',
    period: { startDate, endDate, days: 28 },
    freshnessNote: 'The end date is intentionally three JST calendar days before collection to reduce incomplete-day reporting.',
    metrics: METRICS.split(','),
    channelDaily: channel,
    topVideos: videoReport.rows.map((row) => {
      const videoId = String(row.video ?? '');
      return { videoId, metadata: metadataById.get(videoId) ?? null, metrics: row };
    }),
    publishedLogCount: legacyPublishedVideos.length,
    annotatedWorldDiscovery,
    episodeDaily,
    retention,
    distribution: { trafficSources, contentTypes, recentTraffic, videoStatus },
  };

  const outputDir = path.resolve('analytics/snapshots');
  fs.mkdirSync(outputDir, { recursive: true });
  const date = jstDate();
  const serialized = JSON.stringify(snapshot, null, 2) + '\n';
  fs.writeFileSync(path.join(outputDir, date + '.json'), serialized);
  fs.mkdirSync(path.resolve('analytics'), { recursive: true });
  fs.writeFileSync(path.resolve('analytics/latest.json'), serialized);

  console.log(JSON.stringify({
    status: 'ok',
    collectedAt: now,
    period: snapshot.period,
    channelDailyRows: channel.rows.length,
    topVideoRows: videoReport.rows.length,
    retentionRequested: retention.length,
    retentionErrors: retention.filter((item) => 'error' in item).length,
    trafficSources: trafficSources.rows,
    contentTypes: contentTypes.rows,
    videoStatusError: 'error' in videoStatus ? videoStatus.error : null,
    output: 'analytics/snapshots/' + date + '.json',
  }, null, 2));
}

main().catch((error) => {
  console.error('YouTube Analytics collection failed: ' + safeError(error));
  process.exit(1);
});
