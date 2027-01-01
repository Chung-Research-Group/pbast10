// Cached copies of the old submission page may still load this script.
(function () {
  var form = document.querySelector('form[name="abstract-submission"]');
  if (!form) return;
  var notice = document.createElement('p');
  notice.className = 'lead';
  notice.textContent = 'Abstract submissions are closed. We are no longer accepting new submissions.';
  form.replaceWith(notice);
})();
