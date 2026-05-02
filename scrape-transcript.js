
const youtubeUrl = process.argv[2];
const apiToken = process.env.APIFY_TOKEN;

if (!youtubeUrl || !apiToken) {
    console.error('Please provide a YouTube URL and APIFY_TOKEN environment variable');
    process.exit(1);
}

async function run() {
    console.log(`Starting Apify actor for ${youtubeUrl}...`);

    // Using dhrumil/youtube-transcript-scraper
    const runResponse = await fetch('https://api.apify.com/v2/acts/dhrumil~youtube-transcript-scraper/runs?token=' + apiToken, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeUrl })
    });

    if (!runResponse.ok) {
        throw new Error(`Failed to start actor: ${await runResponse.text()}`);
    }

    const runData = await runResponse.json();
    const runId = runData.data.id;
    process.stdout.write(`Run started: ${runId}. Waiting for completion...`);

    // Poll for completion
    while (true) {
        const statusResponse = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${apiToken}`);
        const statusData = await statusResponse.json();
        const status = statusData.data.status;

        if (status === 'SUCCEEDED') {
            process.stdout.write(' Succeeded!\n');
            const datasetId = statusData.data.defaultDatasetId;
            const itemsResponse = await fetch(`https://api.apify.com/v2/datasets/${datasetId}/items?token=${apiToken}`);
            const items = await itemsResponse.json();

            if (items.length > 0) {
                console.log(JSON.stringify(items[0], null, 2));
            } else {
                console.log('No items found in dataset.');
            }
            break;
        } else if (status === 'FAILED' || status === 'ABORTED' || status === 'TIMED-OUT') {
            process.stdout.write(` ${status}!\n`);
            throw new Error(`Actor run ${status}`);
        }

        process.stdout.write('.');
        await new Promise(r => setTimeout(r, 2000));
    }
}

run().catch((err) => {
    console.error('\nError:', err.message);
    process.exit(1);
});
