package com.overforge.lifeos

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaPlayer
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

/**
 * Persistent low-latency native audio engine for LifeOS mobile voice.
 *
 * Eliminates per-clause ExoPlayer teardown & AudioFocus flapping by maintaining:
 * - ONE persistent 24kHz PCM16 mono AudioTrack for raw PCM streams & WAV files
 * - ONE reusable MediaPlayer for streamed MP3 fallback responses
 * - Atomic generation counter for <10ms barge-in cutoff
 */
class LifeOsPcmAudioModule(
    private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        private const val TAG = "LifeOsPcmAudio"
        private const val DEFAULT_SAMPLE_RATE = 24000
        private const val EVENT_FIRST_AUDIO = "LifeOsPcmFirstAudio"
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val activeGeneration = AtomicLong(0)

    @Volatile
    private var audioTrack: AudioTrack? = null
    @Volatile
    private var audioTrackSampleRate: Int = 0
    @Volatile
    private var mediaPlayer: MediaPlayer? = null
    @Volatile
    private var activeConnection: HttpURLConnection? = null
    @Volatile
    private var activeMp3TempFile: File? = null

    override fun getName(): String = "LifeOsPcmAudio"

    private fun speechAudioAttributes(): AudioAttributes {
        return AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
    }

    private fun ensureAudioTrack(sampleRate: Int): AudioTrack {
        val existing = audioTrack
        if (existing != null && audioTrackSampleRate == sampleRate && existing.state == AudioTrack.STATE_INITIALIZED) {
            return existing
        }
        try {
            existing?.pause()
            existing?.flush()
            existing?.release()
        } catch (_: Exception) {}

        val minBuf = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(4096)

        val track = AudioTrack.Builder()
            .setAudioAttributes(speechAudioAttributes())
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            )
            .setBufferSizeInBytes(minBuf * 2)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()

        audioTrack = track
        audioTrackSampleRate = sampleRate
        return track
    }

    private fun emitFirstAudio(gen: Long) {
        try {
            val map = Arguments.createMap().apply {
                putDouble("generation", gen.toDouble())
            }
            reactContext
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_FIRST_AUDIO, map)
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun addListener(eventName: String?) {
        // Required for NativeEventEmitter compatibility
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for NativeEventEmitter compatibility
    }

    @ReactMethod
    fun streamPcmPost(
        urlStr: String,
        bearerToken: String,
        jsonBody: String,
        promise: Promise
    ) {
        val myGen = activeGeneration.incrementAndGet()
        abortActiveTransportOnly()

        worker.execute {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 8000
                    readTimeout = 15000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                    if (bearerToken.isNotBlank()) {
                        setRequestProperty("Authorization", "Bearer $bearerToken")
                    }
                }
                activeConnection = conn

                OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use {
                    it.write(jsonBody)
                }

                val code = conn.responseCode
                if (myGen != activeGeneration.get()) {
                    promise.resolve("cancelled")
                    return@execute
                }
                if (code !in 200..299) {
                    promise.reject("HTTP_$code", "TTS stream returned HTTP $code")
                    return@execute
                }

                val contentType = (conn.getHeaderField("content-type") ?: "").lowercase()
                val audioFormat = (conn.getHeaderField("x-lifeos-audio-format") ?: "").lowercase()
                val isRawPcm = audioFormat == "pcm" || contentType.contains("audio/pcm")

                if (isRawPcm) {
                    val track = ensureAudioTrack(DEFAULT_SAMPLE_RATE)
                    if (track.playState != AudioTrack.PLAYSTATE_PLAYING) {
                        track.play()
                    }
                    val input = conn.inputStream
                    val buf = ByteArray(4096)
                    var carry = -1
                    var firstSent = false
                    while (myGen == activeGeneration.get()) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        var offset = 0
                        if (carry >= 0) {
                            val pair = byteArrayOf(carry.toByte(), buf[0])
                            track.write(pair, 0, 2)
                            carry = -1
                            offset = 1
                        }
                        val remaining = read - offset
                        val even = remaining and 1.inv()
                        if (even > 0) {
                            if (!firstSent) {
                                firstSent = true
                                emitFirstAudio(myGen)
                            }
                            track.write(buf, offset, even)
                        }
                        if (remaining != even) {
                            carry = buf[offset + even].toInt() and 0xFF
                        }
                    }
                    if (myGen == activeGeneration.get()) {
                        promise.resolve("pcm_done")
                    } else {
                        promise.resolve("cancelled")
                    }
                } else {
                    // Streamed MP3/WAV response: write to cache & play on ONE reusable MediaPlayer (zero ExoPlayer teardown)
                    val ext = if (audioFormat == "wav" || contentType.contains("wav")) "wav" else "mp3"
                    val outFile = File(reactContext.cacheDir, "lifeos_tts_stream.$ext")
                    FileOutputStream(outFile, false).use { out ->
                        conn.inputStream.copyTo(out, 8192)
                    }
                    activeMp3TempFile = outFile
                    if (myGen != activeGeneration.get()) {
                        promise.resolve("cancelled")
                        return@execute
                    }

                    if (ext == "wav") {
                        playWavInternal(outFile.absolutePath, myGen, promise)
                    } else {
                        playMp3ReusableInternal(outFile, myGen, promise)
                    }
                }
            } catch (e: Exception) {
                if (myGen != activeGeneration.get()) {
                    promise.resolve("cancelled")
                } else {
                    Log.w(TAG, "streamPcmPost failed", e)
                    promise.reject("TTS_STREAM_ERR", e.message ?: "Stream error")
                }
            } finally {
                if (activeConnection === conn) activeConnection = null
                try { conn?.disconnect() } catch (_: Exception) {}
            }
        }
    }

    @ReactMethod
    fun playWavFile(filePath: String, promise: Promise) {
        val myGen = activeGeneration.incrementAndGet()
        abortActiveTransportOnly()
        worker.execute {
            playWavInternal(filePath.removePrefix("file://"), myGen, promise)
        }
    }

    private fun playWavInternal(cleanPath: String, myGen: Long, promise: Promise) {
        try {
            val file = File(cleanPath)
            if (!file.exists() || file.length() < 44) {
                promise.reject("WAV_MISSING", "WAV file missing or empty")
                return
            }

            FileInputStream(file).use { fis ->
                val header = ByteArray(44)
                val hRead = fis.read(header)
                if (hRead < 44) {
                    promise.reject("WAV_HEADER", "Invalid WAV header")
                    return@playWavInternal
                }
                val sampleRate = readLittleEndianInt(header, 24).coerceIn(8000, 48000)
                // Locate "data" chunk cleanly in case extra RIFF metadata exists
                var dataStart = 12
                val fileBytes = fis.channel.size()
                var dataOffset = 44L
                if (!(header[36] == 'd'.code.toByte() && header[37] == 'a'.code.toByte() && header[38] == 't'.code.toByte() && header[39] == 'a'.code.toByte())) {
                    // Fallback simple scan in first 512 bytes
                    val scan = ByteArray(minOf(512L, fileBytes).toInt())
                    FileInputStream(file).use { it.read(scan) }
                    var found = -1
                    for (i in 12 until scan.size - 8) {
                        if (scan[i] == 'd'.code.toByte() && scan[i + 1] == 'a'.code.toByte() && scan[i + 2] == 't'.code.toByte() && scan[i + 3] == 'a'.code.toByte()) {
                            found = i + 8
                            break
                        }
                    }
                    if (found > 0) dataOffset = found.toLong()
                }
                fis.channel.position(dataOffset)

                val track = ensureAudioTrack(sampleRate)
                if (track.playState != AudioTrack.PLAYSTATE_PLAYING) {
                    track.play()
                }
                val buf = ByteArray(4096)
                var firstSent = false
                while (myGen == activeGeneration.get()) {
                    val n = fis.read(buf)
                    if (n <= 0) break
                    val even = n and 1.inv()
                    if (even > 0) {
                        if (!firstSent) {
                            firstSent = true
                            emitFirstAudio(myGen)
                        }
                        track.write(buf, 0, even)
                    }
                }
            }
            promise.resolve(if (myGen == activeGeneration.get()) "wav_done" else "cancelled")
        } catch (e: Exception) {
            if (myGen == activeGeneration.get()) {
                promise.reject("WAV_ERR", e.message ?: "WAV playback error")
            } else {
                promise.resolve("cancelled")
            }
        }
    }

    private fun playMp3ReusableInternal(file: File, myGen: Long, promise: Promise) {
        try {
            val mp = mediaPlayer ?: MediaPlayer().also {
                it.setAudioAttributes(speechAudioAttributes())
                mediaPlayer = it
            }
            try {
                if (mp.isPlaying) mp.stop()
                mp.reset()
            } catch (_: Exception) {}

            var settled = false
            mp.setOnCompletionListener {
                if (!settled) {
                    settled = true
                    promise.resolve("mp3_done")
                }
            }
            mp.setOnErrorListener { _, what, extra ->
                if (!settled) {
                    settled = true
                    promise.reject("MP3_ERR", "MediaPlayer error $what/$extra")
                }
                true
            }
            mp.setDataSource(file.absolutePath)
            mp.prepare()
            if (myGen != activeGeneration.get()) {
                if (!settled) {
                    settled = true
                    promise.resolve("cancelled")
                }
                return
            }
            emitFirstAudio(myGen)
            mp.start()
        } catch (e: Exception) {
            promise.reject("MP3_PLAY_ERR", e.message ?: "MP3 playback error")
        }
    }

    private fun readLittleEndianInt(b: ByteArray, off: Int): Int {
        return (b[off].toInt() and 0xFF) or
            ((b[off + 1].toInt() and 0xFF) shl 8) or
            ((b[off + 2].toInt() and 0xFF) shl 16) or
            ((b[off + 3].toInt() and 0xFF) shl 24)
    }

    private fun abortActiveTransportOnly() {
        try { activeConnection?.disconnect() } catch (_: Exception) {}
        activeConnection = null
        try {
            audioTrack?.let {
                if (it.playState == AudioTrack.PLAYSTATE_PLAYING) {
                    it.pause()
                }
                it.flush()
            }
        } catch (_: Exception) {}
        try {
            mediaPlayer?.let {
                if (it.isPlaying) it.stop()
                it.reset()
            }
        } catch (_: Exception) {}
    }

    @ReactMethod
    fun stopImmediate() {
        activeGeneration.incrementAndGet()
        abortActiveTransportOnly()
    }

    @ReactMethod
    fun release() {
        activeGeneration.incrementAndGet()
        abortActiveTransportOnly()
        try {
            audioTrack?.release()
            audioTrack = null
        } catch (_: Exception) {}
        try {
            mediaPlayer?.release()
            mediaPlayer = null
        } catch (_: Exception) {}
        try {
            activeMp3TempFile?.delete()
            activeMp3TempFile = null
        } catch (_: Exception) {}
    }
}
