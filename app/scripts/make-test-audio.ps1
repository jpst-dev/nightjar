# Test audio for the noise-suppression checks (plan 3c): two 48 kHz mono 16-bit WAVs for
# Chromium's --use-file-for-fake-audio-capture (which loops the file).
#   speech.wav  a spoken sentence (Windows text-to-speech, System.Speech; no dependency)
#   noise.wav   keyboard-like clicks over steady white noise, no voice (synthetic, fixed seed)
#
#   pwsh app/scripts/make-test-audio.ps1 [-OutDir <dir>] [-Seconds 10]
# Default -OutDir is %TEMP%\patio-share-harness (the harness scratch dir).
param(
  [string]$OutDir = (Join-Path $env:TEMP 'patio-share-harness'),
  [int]$Seconds = 10
)
$ErrorActionPreference = 'Stop'
$rate = 48000
New-Item -ItemType Directory -Force $OutDir | Out-Null

# 1. speech.wav: the installed default voice, straight to a 48 kHz mono file.
Add-Type -AssemblyName System.Speech
$speechPath = Join-Path $OutDir 'speech.wav'
$format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(
  $rate, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $synth.SetOutputToWaveFile($speechPath, $format)
  # Plain sentences without long pauses, so the level over 10 s is mostly voice. In the
  # voice's own language when that is Portuguese (the default voice on a pt-BR Windows).
  $text = if ($synth.Voice.Culture.Name -like 'pt*') {
    'Este é um teste de microfone para a chamada de voz. Um, dois, três, quatro, cinco, seis, sete, oito, nove, dez. ' +
    'A raposa marrom pula sobre o cachorro, e depois continua falando para o nível ficar estável.'
  } else {
    'This is a microphone test for the voice call. One, two, three, four, five, six, seven, eight, nine, ten. ' +
    'The quick brown fox jumps over the lazy dog, and then it keeps talking so the level stays steady.'
  }
  $synth.Speak($text)
  $voice = $synth.Voice.Name
} finally {
  $synth.Dispose()
}

# 2. noise.wav: white noise at about -40 dBFS RMS plus 7 clicks per second. A click is a
# 12 ms burst of noise with a fast exponential decay, peaking near -8 dBFS (a key press),
# followed 60-90 ms later by a quieter one (the release).
$n = $rate * $Seconds
$samples = [double[]]::new($n)
$rng = [System.Random]::new(20261109)
$floor = 0.01 * [math]::Sqrt(3)  # uniform noise in [-a, a] has RMS a / sqrt(3): RMS 0.01 = -40 dBFS
for ($i = 0; $i -lt $n; $i++) { $samples[$i] = ($rng.NextDouble() * 2 - 1) * $floor }
function Add-Click([int]$At, [double]$Peak) {
  $len = [int]($rate * 0.012)
  for ($k = 0; $k -lt $len -and ($At + $k) -lt $n; $k++) {
    $samples[$At + $k] += ($rng.NextDouble() * 2 - 1) * $Peak * [math]::Exp(-$k / ($rate * 0.002))
  }
}
$clicks = 0
$t = 0.05
while ($t -lt $Seconds) {
  Add-Click ([int]($t * $rate)) (0.4 * (0.7 + 0.3 * $rng.NextDouble()))
  Add-Click ([int](($t + 0.06 + 0.03 * $rng.NextDouble()) * $rate)) 0.15
  $clicks++
  $t += (1.0 / 7) * (0.6 + 0.8 * $rng.NextDouble())
}

$noisePath = Join-Path $OutDir 'noise.wav'
$fs = [System.IO.File]::Create($noisePath)
$w = [System.IO.BinaryWriter]::new($fs)
try {
  $dataBytes = $n * 2
  $w.Write([System.Text.Encoding]::ASCII.GetBytes('RIFF')); $w.Write([int](36 + $dataBytes))
  $w.Write([System.Text.Encoding]::ASCII.GetBytes('WAVEfmt ')); $w.Write([int]16)
  $w.Write([int16]1); $w.Write([int16]1); $w.Write([int]$rate); $w.Write([int]($rate * 2))
  $w.Write([int16]2); $w.Write([int16]16)
  $w.Write([System.Text.Encoding]::ASCII.GetBytes('data')); $w.Write([int]$dataBytes)
  foreach ($s in $samples) {
    $w.Write([int16][math]::Round([math]::Max(-1.0, [math]::Min(1.0, $s)) * 32767))
  }
} finally {
  $w.Dispose()
  $fs.Dispose()
}

Write-Host "speech.wav: $speechPath (voice: $voice, $([math]::Round((Get-Item $speechPath).Length / ($rate * 2), 1)) s)"
Write-Host "noise.wav:  $noisePath ($Seconds s, $clicks key presses, white noise floor -40 dBFS RMS)"
