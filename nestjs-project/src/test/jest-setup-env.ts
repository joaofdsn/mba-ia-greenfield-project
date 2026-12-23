// Runs after `dotenv/config` in every Jest process (unit, integration, e2e).
// Test jobs live under their own Redis key prefix, so the `video-worker`
// container never consumes them and tests never see the dev queue.
process.env.QUEUE_PREFIX = 'streamtube-test';
