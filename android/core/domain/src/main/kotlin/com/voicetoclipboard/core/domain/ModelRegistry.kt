package com.voicetoclipboard.core.domain

data class LocalModelSpec(
    val key: String,
    val tier: String,
    val backend: String,
    val name: String,
    val description: String,
    val languages: List<String>,
    val archiveName: String,
    val expectedFiles: List<String>,
    val downloadBytes: Long,
    val sha256: String,
    val ramEstimate: String,
    val sourceUrl: String,
    val license: String,
    val mirrorBase: String? = null,
    val fileHashes: Map<String, String> = emptyMap(),
    val recommended: Boolean = false,
    val fast: Boolean = false,
    val phraseLimit: Int? = null
) {
    val downloadUrl: String
        get() = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/$archiveName"

    val downloadSizeMib: String
        get() = String.format(java.util.Locale.US, "%.1f MiB", downloadBytes / (1024.0 * 1024.0))
}

object ModelRegistry {
    val models: List<LocalModelSpec> = listOf(
        LocalModelSpec(
            key = "moonshine-en",
            tier = "moonshine",
            backend = "moonshine-v2",
            name = "Moonshine Tiny EN",
            description = "Compact English dictation for short phrases.",
            languages = listOf("en"),
            archiveName = "sherpa-onnx-moonshine-tiny-en-quantized-2026-02-27.tar.bz2",
            expectedFiles = listOf("encoder_model.ort", "decoder_model_merged.ort", "tokens.txt"),
            downloadBytes = 29_858_559L,
            sha256 = "9ec31b342d8fa3240c3b81b8f82e1cf7e3ac467c93ca5a999b741d5887164f8d",
            ramEstimate = "~120 MB RAM",
            sourceUrl = "https://github.com/moonshine-ai/moonshine",
            license = "Moonshine AI - MIT",
            fast = true,
            phraseLimit = 10
        ),
        LocalModelSpec(
            key = "mini-multilingual",
            tier = "mini",
            backend = "nemo-transducer",
            name = "FastConformer Transducer - Ultra-Fast (Recommended)",
            description = "NVIDIA NeMo FastConformer INT8. Fast, accurate for EN/ES/DE/FR/IT/PL/RU/UK/BE/HR.",
            languages = listOf("auto", "en", "es", "de", "fr", "it", "pl", "ru", "uk", "be", "hr"),
            archiveName = "sherpa-onnx-nemo-fast-conformer-transducer-be-de-en-es-fr-hr-it-pl-ru-uk-20k-int8.tar.bz2",
            expectedFiles = listOf("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"),
            downloadBytes = 106_546_673L,
            sha256 = "06072bad277f0f4c29cc866d7c62b0e47936da39afafeae453faa925025ccad6",
            ramEstimate = "about 270 MB RAM",
            sourceUrl = "https://k2-fsa.github.io/sherpa/onnx/pretrained_models/offline-transducer/nemo-transducer.html",
            license = "NVIDIA - CC BY 4.0",
            recommended = true,
            fast = true
        ),
        LocalModelSpec(
            key = "x-asr-zh-en",
            tier = "x-asr",
            backend = "zipformer",
            name = "X-ASR",
            description = "Chinese and English with automatic punctuation.",
            languages = listOf("zh", "en"),
            archiveName = "sherpa-onnx-x-asr-zipformer-transducer-zh-en-punct-int8-2026-06-03.tar.bz2",
            expectedFiles = listOf(
                "encoder-epoch-99-avg-1.int8.onnx",
                "decoder-epoch-99-avg-1.onnx",
                "joiner-epoch-99-avg-1.int8.onnx",
                "tokens.txt"
            ),
            downloadBytes = 136_396_739L,
            sha256 = "5d02c36d7b44e886b7c8f0d8e051f8713acab96c264bb6ef9e718be39a6a2224",
            ramEstimate = "~320 MB RAM",
            sourceUrl = "https://github.com/Gilgamesh-J/X-ASR",
            license = "X-ASR - Apache-2.0",
            fast = true
        ),
        LocalModelSpec(
            key = "canary-180m",
            tier = "canary",
            backend = "canary",
            name = "Canary 180M Flash",
            description = "Punctuation and capitalization in EN, ES, DE, or FR.",
            languages = listOf("en", "es", "de", "fr"),
            archiveName = "sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8.tar.bz2",
            expectedFiles = listOf("encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt"),
            downloadBytes = 153_692_328L,
            sha256 = "7a38ed8b13f014ad632b09ff8d22e0c6f1359dd046af9235d281dfae841b9ab9",
            ramEstimate = "~380 MB RAM",
            sourceUrl = "https://huggingface.co/nvidia/canary-180m-flash",
            license = "NVIDIA - CC BY 4.0",
            phraseLimit = 20
        ),
        LocalModelSpec(
            key = "zh-en-light",
            tier = "zh-light",
            backend = "sense-voice",
            name = "SenseVoice - Chinese + English (Light)",
            description = "Alibaba SenseVoice INT8 for ZH, EN, YUE, JA, KO with automatic language detection and ITN.",
            languages = listOf("auto", "zh", "en", "yue", "ja", "ko"),
            archiveName = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",
            expectedFiles = listOf("model.int8.onnx", "tokens.txt"),
            downloadBytes = 165_783_878L,
            sha256 = "7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63",
            ramEstimate = "about 400 MB RAM",
            sourceUrl = "https://github.com/FunAudioLLM/SenseVoice",
            license = "Apache-2.0 compatible",
            mirrorBase = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/main",
            fileHashes = mapOf(
                "model.int8.onnx" to "12ca1a2ae7ecf3e0019ef2822307ee0b5cadc9196569e379b4c4026f8205276d",
                "tokens.txt" to "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"
            ),
            fast = true
        ),
        LocalModelSpec(
            key = "tiny-multilingual",
            tier = "tiny",
            backend = "zipformer",
            name = "Zipformer Transducer - Lightning Fast (INT8)",
            description = "k2-fsa Zipformer Transducer INT8 (LibriSpeech). English only.",
            languages = listOf("en"),
            archiveName = "sherpa-onnx-zipformer-en-2023-06-26.tar.bz2",
            expectedFiles = listOf(
                "encoder-epoch-99-avg-1.int8.onnx",
                "decoder-epoch-99-avg-1.int8.onnx",
                "joiner-epoch-99-avg-1.int8.onnx",
                "tokens.txt"
            ),
            downloadBytes = 307_666_046L,
            sha256 = "652181d80dfe0e8e0659cf32036d1d6ef56fa2f1ab5b35c54d0cee8a663e8954",
            ramEstimate = "about 180 MB RAM",
            sourceUrl = "https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-en-2023-06-26",
            license = "Apache-2.0",
            mirrorBase = "https://huggingface.co/csukuangfj/sherpa-onnx-zipformer-en-2023-06-26/resolve/main",
            fileHashes = mapOf(
                "encoder-epoch-99-avg-1.int8.onnx" to "52a48f46c17b19a36fe3927c4d59479bb16eeb2493313ed82c4bf775c2cb8bc8",
                "decoder-epoch-99-avg-1.int8.onnx" to "783cd6b23b8db8e14a43804ecf972ae96e71499cce799e334ab95c961800d797",
                "joiner-epoch-99-avg-1.int8.onnx" to "48de5d6467a2ab1e72cb5c4d828330be06524d877bc458118b6a4198ca031357",
                "tokens.txt" to "49e3c2646595fd907228b3c6787069658f67b17377c60aeb8619c4551b2316fb"
            )
        ),
        LocalModelSpec(
            key = "parakeet-v3",
            tier = "parakeet",
            backend = "nemo-transducer",
            name = "Parakeet TDT 0.6B v3",
            description = "NVIDIA INT8 dictation with punctuation in 25 European languages.",
            languages = listOf("auto", "en", "es", "de", "fr", "it", "pt"),
            archiveName = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2",
            expectedFiles = listOf("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"),
            downloadBytes = 487_211_443L,
            sha256 = "1495e91b59d7fc53ddca91f3431758ec99f8fa253fdb0e1e851be0f72b14b0f9",
            ramEstimate = "~1 GB RAM",
            sourceUrl = "https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3",
            license = "NVIDIA - CC BY 4.0"
        ),
        LocalModelSpec(
            key = "zh-en-big",
            tier = "zh-big",
            backend = "fire-red-asr-ctc",
            name = "FireRedASR2 CTC - Chinese + English (Big)",
            description = "ByteDance FireRedASR2 INT8. High-precision Chinese and English code-switching.",
            languages = listOf("auto", "zh", "en"),
            archiveName = "sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25.tar.bz2",
            expectedFiles = listOf("model.int8.onnx", "tokens.txt"),
            downloadBytes = 520_516_278L,
            sha256 = "1da8b737ecc5e29f36759a4460c754863e7c919a4ba325aea187331fbfc83274",
            ramEstimate = "~1.1 GB RAM",
            sourceUrl = "https://github.com/FireRedTeam/FireRedASR",
            license = "FireRedASR model license",
            mirrorBase = "https://huggingface.co/csukuangfj2/sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25/resolve/main",
            fileHashes = mapOf(
                "model.int8.onnx" to "ca3dbabd82170110cc0b343c2890866d449984bc9cd92b9a18371ff80a81bb99",
                "tokens.txt" to "1bc613de2112d257e61a349c3e72d1b1a9cf19c33d3ca954197ad2171e5ea07b"
            )
        ),
        LocalModelSpec(
            key = "rumble-2-flash",
            tier = "rumble",
            backend = "qwen3-asr",
            name = "Rumble-2-Flash",
            description = "Automatic language detection including English, Spanish, and Mandarin.",
            languages = listOf("auto", "en", "es", "zh"),
            archiveName = "sherpa-onnx-rumble-2-flash-int8-2026-12-04.tar.bz2",
            expectedFiles = listOf(
                "conv_frontend.onnx", "encoder.int8.onnx", "decoder.int8.onnx",
                "tokenizer/vocab.json", "tokenizer/merges.txt", "tokenizer/tokenizer_config.json",
                "tokenizer/added_tokens.json", "tokenizer/special_tokens_map.json",
                "tokenizer/tokenizer.json", "tokenizer/config.json",
                "tokenizer/generation_config.json", "LICENSE"
            ),
            downloadBytes = 559_668_201L,
            sha256 = "c79f486d5a042af4c1ab7b53e481422fa7692a02a5f3bc8985e2c984439d1c41",
            ramEstimate = "~1.2 GB RAM",
            sourceUrl = "https://huggingface.co/Reson8/Rumble-2-Flash",
            license = "Reson8 - Apache-2.0",
            phraseLimit = 20
        ),
        LocalModelSpec(
            key = "big-multilingual",
            tier = "big",
            backend = "whisper",
            name = "Whisper Turbo INT8",
            description = "Distilled Whisper large-v3 INT8 with selectable spoken language.",
            languages = listOf("auto", "en", "es", "zh"),
            archiveName = "sherpa-onnx-whisper-turbo.tar.bz2",
            expectedFiles = listOf("turbo-encoder.int8.onnx", "turbo-decoder.int8.onnx", "turbo-tokens.txt"),
            downloadBytes = 563_790_207L,
            sha256 = "b11acbbcd660b44a8e0df33724feb5aaa709cf65668f2823d59f656312544f22",
            ramEstimate = "about 950 MB RAM",
            sourceUrl = "https://github.com/openai/whisper",
            license = "MIT License (OpenAI)",
            mirrorBase = "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-turbo/resolve/main",
            fileHashes = mapOf(
                "turbo-encoder.int8.onnx" to "b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b",
                "turbo-decoder.int8.onnx" to "20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547",
                "turbo-tokens.txt" to "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"
            )
        ),
        LocalModelSpec(
            key = "omni-multilingual",
            tier = "light",
            backend = "whisper",
            name = "Whisper Small INT8 - Global Multilingual",
            description = "OpenAI Whisper Small INT8 across 99+ languages.",
            languages = listOf("auto", "en", "es", "zh"),
            archiveName = "sherpa-onnx-whisper-small.tar.bz2",
            expectedFiles = listOf("small-encoder.int8.onnx", "small-decoder.int8.onnx", "small-tokens.txt"),
            downloadBytes = 639_387_718L,
            sha256 = "486a46afbb7ba798507190ffe02fea2dd726049af212e774537efac6afb210a6",
            ramEstimate = "about 550 MB RAM",
            sourceUrl = "https://github.com/openai/whisper",
            license = "MIT License (OpenAI)",
            mirrorBase = "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-small/resolve/main",
            fileHashes = mapOf(
                "small-encoder.int8.onnx" to "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9",
                "small-decoder.int8.onnx" to "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee",
                "small-tokens.txt" to "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126"
            )
        )
    )

    private val byKey = models.associateBy { it.key }
    private val byTier = models.associateBy { it.tier }

    fun getModel(key: String): LocalModelSpec? = byKey[key]
    fun getModelKeyForTier(tier: String): String = byTier[tier]?.key ?: "omni-multilingual"
    fun isValidTier(tier: String): Boolean = byTier.containsKey(tier)

    fun recommendedTierForRam(ramGb: Int, uiLanguage: String = "en"): String = when {
        uiLanguage == "zh" -> "zh-light"
        uiLanguage == "es" -> "mini"
        ramGb <= 4 -> "moonshine"
        else -> "mini"
    }

    fun languageHint(model: LocalModelSpec, preferred: String): String = when (model.backend) {
        "canary" -> if (preferred in listOf("en", "es", "de", "fr")) preferred else "en"
        "whisper" -> if (preferred in listOf("es", "zh", "ja", "ko")) preferred else "en"
        else -> "auto"
    }

    // Mirrors desktop model-picker coverage: only the three dictation languages are filtered.
    private val pickerCoverageByTier = mapOf(
        "moonshine" to listOf("en"),
        "tiny" to listOf("en"),
        "mini" to listOf("en", "es"),
        "parakeet" to listOf("en", "es"),
        "canary" to listOf("en", "es"),
        "zh-light" to listOf("zh", "en"),
        "zh-big" to listOf("zh", "en"),
        "x-asr" to listOf("zh", "en")
    )

    fun pickerCoverage(model: LocalModelSpec): List<String> =
        pickerCoverageByTier[model.tier] ?: listOf("en", "es", "zh")

    fun fitSummary(tier: String): String = when (tier) {
        "moonshine" -> "Short English notes \u00b7 smallest download"
        "tiny" -> "English only \u00b7 low memory use"
        "mini" -> "English, Spanish and 8 more \u00b7 automatic"
        "parakeet" -> "25 European languages \u00b7 punctuation"
        "canary" -> "English, Spanish, French or German \u00b7 punctuation"
        "x-asr" -> "Chinese and English \u00b7 punctuation"
        "zh-light" -> "Mandarin, Cantonese, English, Japanese and Korean"
        "zh-big" -> "Mandarin dictation with English terms"
        "rumble" -> "Automatic language detection \u00b7 experimental"
        "light" -> "Choose the spoken language \u00b7 punctuation"
        "big" -> "Larger Whisper model \u00b7 selectable language"
        else -> ""
    }

    fun shortRam(value: String): String =
        value.trim().replace(Regex("^about\\s+", RegexOption.IGNORE_CASE), "~")

    fun downloadMiB(model: LocalModelSpec): Int =
        kotlin.math.round(model.downloadBytes / 1048576.0).toInt()

    // Desktop c852af0: always order strictly by download size, smallest to largest.
    fun sortForPicker(selectedKey: String, installedKeys: Set<String>): List<LocalModelSpec> =
        models.sortedWith(
            compareBy<LocalModelSpec> { it.downloadBytes }
                .thenBy { it.name.lowercase() }
        )
}
