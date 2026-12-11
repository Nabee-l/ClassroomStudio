document.querySelector('#click')?.addEventListener('click', () => {
  const message = document.querySelector('#message');
  if (message) message.textContent = 'Module script loaded from a relative local path.';
});
