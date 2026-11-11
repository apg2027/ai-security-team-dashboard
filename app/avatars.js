/* Choosing a picture for the owner or an agent. Settings and Agent setup call this; avatars.py stores the result.

   The picture is cropped to a centred square and resized here, so a large phone photo becomes a small PNG before
   it leaves the page. Afterwards every picture already on screen is swapped, and 'scylax:avatars' tells the rest. */
(function () {
  "use strict";

  var EDGE = 512;
  var MAX_INPUT_BYTES = 40 * 1024 * 1024;
  var CUTOUT = "/avatar-default-cutout.png";
  var picker = null;

  function small(key) { return "/avatar-" + key + "-sm.webp"; }

  function apiPath(subject) { return "/api/avatars/" + subject; }

  function decode(file) {
    return new Promise(function (resolve, reject) {
      if (file.size > MAX_INPUT_BYTES) { reject(new Error("That picture is too large.")); return; }
      var address = URL.createObjectURL(file), image = new Image();
      image.onload = function () { URL.revokeObjectURL(address); resolve(image); };
      image.onerror = function () { URL.revokeObjectURL(address); reject(new Error("That file couldn't be opened as a picture.")); };
      image.src = address;
    });
  }

  function squarePng(image) {
    var side = Math.min(image.naturalWidth, image.naturalHeight);
    var edge = Math.min(EDGE, side);
    var canvas = document.createElement("canvas");
    canvas.width = canvas.height = edge;
    canvas.getContext("2d").drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2,
      side, side, 0, 0, edge, edge);
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob); else reject(new Error("That picture couldn't be prepared."));
      }, "image/png");
    });
  }

  function send(subject, options) {
    return fetch(apiPath(subject), options).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) throw new Error(data.error || "The picture couldn't be saved.");
        return data.url || null;
      });
    });
  }

  function swapImages(from, to) {
    document.querySelectorAll("img").forEach(function (image) {
      if (image.getAttribute("src") === from) image.setAttribute("src", to);
    });
  }

  function syncGlobe(previous, current, isCustom) {
    var globe = document.getElementById("globe-portrait-img");
    if (!globe) return;
    var shown = globe.getAttribute("href");
    if (isCustom && (shown === CUTOUT || shown === previous)) globe.setAttribute("href", current);
    else if (!isCustom && shown === previous) globe.setAttribute("href", CUTOUT);
  }

  /* Static small portraits in the page's markup. The original is remembered so a removal can put it back. */
  function syncSmall(key, url) {
    document.querySelectorAll('img[src="' + small(key) + '"], img[data-builtin-src="' + small(key) + '"]').forEach(function (image) {
      if (!image.dataset.builtinSrc) image.dataset.builtinSrc = image.getAttribute("src");
      image.setAttribute("src", url || image.dataset.builtinSrc);
    });
  }

  function applyAgent(key, url) {
    var previous = window.AV(key);
    if (url) {
      window.__CUSTOM_PORTRAITS__[key] = url;
      window.__PORTRAITS__[key] = url;
    } else {
      delete window.__CUSTOM_PORTRAITS__[key];
      if (window.__BUILTIN_PORTRAITS__[key]) window.__PORTRAITS__[key] = window.__BUILTIN_PORTRAITS__[key];
      else delete window.__PORTRAITS__[key];
    }
    var current = window.AV(key);
    swapImages(previous, current);
    syncSmall(key, url);
    if (key === "default") syncGlobe(previous, current, Boolean(url));
  }

  function changed(subject, url) {
    if (subject === "owner") window.__OWNER_AVATAR__ = url;
    else applyAgent(subject.split("/")[1], url);
    window.dispatchEvent(new Event("scylax:avatars"));
    return url;
  }

  function upload(subject, file) {
    return decode(file).then(squarePng).then(function (png) {
      return send(subject, { method: "POST", headers: { "Content-Type": "image/png" }, body: png });
    }).then(function (url) { return changed(subject, url); });
  }

  /* Opens the file chooser. Resolves when a picture is saved, and stays pending if the owner cancels. */
  function choose(subject) {
    return new Promise(function (resolve, reject) {
      if (picker) picker.remove();              // left behind if the last chooser was cancelled
      var input = picker = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.hidden = true;
      input.addEventListener("change", function () {
        var file = input.files && input.files[0];
        input.remove();
        if (file) upload(subject, file).then(resolve, reject);
      });
      document.body.appendChild(input);         // WebKit can drop the change event of a detached input
      input.click();
    });
  }

  function remove(subject) {
    return send(subject, { method: "DELETE" }).then(function () { return changed(subject, null); });
  }

  window.ScylaxAvatars = { choose: choose, remove: remove, upload: upload };

  Object.keys(window.__CUSTOM_PORTRAITS__ || {}).forEach(function (key) {
    syncSmall(key, window.__CUSTOM_PORTRAITS__[key]);
    if (key === "default") syncGlobe(CUTOUT, window.__CUSTOM_PORTRAITS__[key], true);
  });
})();
