(function () {
  async function parseJsonSafe(res) {
    const raw = await res.text();
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      return { error: raw.slice(0, 180) || `Server error (${res.status}).` };
    }
  }

  function showToast(message) {
    const region = document.getElementById('toast-region');
    if (!region) return;
    const item = document.createElement('div');
    item.className = 'toast';
    item.textContent = message;
    region.appendChild(item);
    window.setTimeout(() => item.remove(), 4000);
  }

  function setupDropzone(dropzoneEl, inputEl, onFile) {
    if (!dropzoneEl || !inputEl) return;

    dropzoneEl.addEventListener('click', () => inputEl.click());
    dropzoneEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        inputEl.click();
      }
    });
    dropzoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzoneEl.classList.add('dragging');
    });
    dropzoneEl.addEventListener('dragleave', () => {
      dropzoneEl.classList.remove('dragging');
    });
    dropzoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzoneEl.classList.remove('dragging');
      const file = e.dataTransfer?.files?.[0];
      if (file) onFile(file);
    });
    inputEl.addEventListener('change', () => {
      const file = inputEl.files?.[0];
      if (file) onFile(file);
    });
  }

  // Encode page wiring
  const encodeForm = document.getElementById('encode-form');
  if (encodeForm) {
    const fileInput = document.getElementById('encode-file');
    const dropzone = document.getElementById('encode-dropzone');
    const previewImg = document.getElementById('encode-preview');
    const dropText = document.getElementById('encode-drop-text');
    const alertBox = document.getElementById('encode-alert');
    const capBox = document.getElementById('capacity-box');
    const capDims = document.getElementById('cap-dims');
    const capMax = document.getElementById('cap-max');
    const capCurrent = document.getElementById('cap-current');
    const capBar = document.getElementById('cap-bar');
    const capStatus = document.getElementById('cap-status');
    const msgInput = document.getElementById('secret-message');
    const pwdInput = document.getElementById('encode-password');
    const progressEl = document.getElementById('encode-progress');
    const submitBtn = document.getElementById('encode-submit');
    const resetBtn = document.getElementById('encode-reset-btn');
    const resultSec = document.getElementById('encode-result-section');
    const compareOrig = document.getElementById('compare-original');
    const compareEnc = document.getElementById('compare-encoded');
    const metricsSummary = document.getElementById('encode-metrics-summary');
    const downloadBtn = document.getElementById('download-encoded-btn');

    let selectedFile = null;
    let maxMessageBytes = 0;
    let encodedDataUrl = '';

    function setError(msg) {
      if (!msg) {
        alertBox.classList.add('hidden');
        alertBox.textContent = '';
        return;
      }
      alertBox.textContent = msg;
      alertBox.classList.remove('hidden');
    }

    function updateCapacityBar() {
      const bytes = new TextEncoder().encode(msgInput.value).length;
      capCurrent.textContent = `${bytes.toLocaleString()} B`;
      if (maxMessageBytes <= 0) return;
      const pct = Math.min(100, (bytes / maxMessageBytes) * 100);
      capBar.style.width = `${pct.toFixed(1)}%`;
      const over = bytes > maxMessageBytes;
      capBar.classList.toggle('danger', over);
      capStatus.textContent = over
        ? `Message exceeds capacity by ${(bytes - maxMessageBytes).toLocaleString()} bytes.`
        : `${(maxMessageBytes - bytes).toLocaleString()} bytes remaining.`;
      submitBtn.disabled = over;
    }

    async function handleFileSelect(file) {
      setError('');
      selectedFile = file;
      previewImg.src = URL.createObjectURL(file);
      previewImg.classList.remove('hidden');
      dropText.classList.add('hidden');

      const fd = new FormData();
      fd.append('image', file);
      const res = await fetch('/api/inspect', { method: 'POST', body: fd });
      const data = await parseJsonSafe(res);
      if (!res.ok) {
        setError(data.error || 'Unable to inspect image.');
        capBox.classList.add('hidden');
        return;
      }
      maxMessageBytes = data.max_message_bytes;
      capDims.textContent = `${data.width} x ${data.height} (${data.format})`;
      capMax.textContent = `${maxMessageBytes.toLocaleString()} B`;
      capBox.classList.remove('hidden');
      updateCapacityBar();
    }

    setupDropzone(dropzone, fileInput, handleFileSelect);
    msgInput.addEventListener('input', updateCapacityBar);

    encodeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      setError('');
      if (!selectedFile) {
        setError('Please select a PNG or BMP image first.');
        return;
      }

      progressEl.classList.remove('hidden');
      submitBtn.disabled = true;
      try {
        const fd = new FormData();
        fd.append('image', selectedFile);
        fd.append('message', msgInput.value);
        fd.append('password', pwdInput.value);

        const res = await fetch('/api/encode', { method: 'POST', body: fd });
        const data = await parseJsonSafe(res);
        if (!res.ok) {
          throw new Error(data.error || 'Encoding failed.');
        }

        encodedDataUrl = data.encoded_image_data_url;
        compareOrig.src = data.original_image_data_url;
        compareEnc.src = encodedDataUrl;
        metricsSummary.textContent = `PSNR: ${data.metrics.psnr_db} dB · Image dimensions: ${data.metrics.width} x ${data.metrics.height}`;
        resultSec.classList.remove('hidden');
        showToast('Message encrypted and embedded into lossless PNG.');
      } catch (err) {
        setError(err.message || 'Encoding failed.');
      } finally {
        progressEl.classList.add('hidden');
        submitBtn.disabled = false;
      }
    });

    downloadBtn.addEventListener('click', () => {
      if (!encodedDataUrl) return;
      const a = document.createElement('a');
      a.href = encodedDataUrl;
      a.download = 'encoded_stego.png';
      a.click();
    });

    resetBtn.addEventListener('click', () => {
      selectedFile = null;
      maxMessageBytes = 0;
      encodedDataUrl = '';
      encodeForm.reset();
      previewImg.classList.add('hidden');
      dropText.classList.remove('hidden');
      capBox.classList.add('hidden');
      resultSec.classList.add('hidden');
      setError('');
    });
  }

  // Decode page wiring
  const decodeForm = document.getElementById('decode-form');
  if (decodeForm) {
    const fileInput = document.getElementById('decode-file');
    const dropzone = document.getElementById('decode-dropzone');
    const previewImg = document.getElementById('decode-preview');
    const dropText = document.getElementById('decode-drop-text');
    const pwdInput = document.getElementById('decode-password');
    const alertBox = document.getElementById('decode-alert');
    const progressEl = document.getElementById('decode-progress');
    const submitBtn = document.getElementById('decode-submit');
    const resetBtn = document.getElementById('decode-reset-btn');
    const outputEl = document.getElementById('decoded-output');
    const metaEl = document.getElementById('decode-meta');
    const copyBtn = document.getElementById('copy-decoded-btn');

    let selectedFile = null;

    function setError(msg) {
      if (!msg) {
        alertBox.classList.add('hidden');
        alertBox.textContent = '';
        return;
      }
      alertBox.textContent = msg;
      alertBox.classList.remove('hidden');
    }

    setupDropzone(dropzone, fileInput, (file) => {
      setError('');
      selectedFile = file;
      previewImg.src = URL.createObjectURL(file);
      previewImg.classList.remove('hidden');
      dropText.classList.add('hidden');
    });

    decodeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      setError('');
      if (!selectedFile) {
        setError('Please select an encoded PNG or BMP image.');
        return;
      }

      progressEl.classList.remove('hidden');
      submitBtn.disabled = true;
      try {
        const fd = new FormData();
        fd.append('image', selectedFile);
        fd.append('password', pwdInput.value);

        const res = await fetch('/api/decode', { method: 'POST', body: fd });
        const data = await parseJsonSafe(res);
        if (!res.ok) {
          throw new Error(data.error || 'Decoding failed.');
        }

        outputEl.textContent = data.result.message;
        metaEl.textContent = `${data.result.width}x${data.result.height} · ${data.result.message_bytes} B plaintext`;
        copyBtn.classList.remove('hidden');
        showToast('Secret message extracted and verified.');
      } catch (err) {
        setError(err.message || 'Decoding failed.');
        outputEl.textContent = 'Extraction failed.';
        copyBtn.classList.add('hidden');
      } finally {
        progressEl.classList.add('hidden');
        submitBtn.disabled = false;
      }
    });

    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(outputEl.textContent || '');
      showToast('Copied extracted message to clipboard.');
    });

    resetBtn.addEventListener('click', () => {
      selectedFile = null;
      decodeForm.reset();
      previewImg.classList.add('hidden');
      dropText.classList.remove('hidden');
      outputEl.textContent = 'No decrypted message yet.';
      metaEl.textContent = '';
      copyBtn.classList.add('hidden');
      setError('');
    });
  }
})();
