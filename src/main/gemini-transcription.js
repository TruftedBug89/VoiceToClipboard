// Both API routes return plain text to the existing timeout and fallback loop.
async function requestTranscript(ai, { model, audioB64, mimeType, prompt }) {
    if (model === 'gemini-transcribe-1') {
        const response = await ai.interactions.create({
            model,
            api_version: 'v1beta',
            store: false,
            input: [{
                type: 'audio',
                data: audioB64,
                mime_type: mimeType.split(';')[0].trim().toLowerCase()
            }],
            generation_config: { transcription_config: { mode: { type: 'verbatim' } } }
        });
        if (response.status && response.status !== 'completed') {
            throw new Error('Transcription did not complete.');
        }
        return (response.output_text ?? '').trim();
    }
    const response = await ai.models.generateContent({
        model,
        contents: [{ inlineData: { data: audioB64, mimeType } }, prompt]
    });
    return (response.text ?? '').trim();
}

module.exports = { requestTranscript };
