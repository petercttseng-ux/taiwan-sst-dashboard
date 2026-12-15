(() => {
  const links = document.querySelectorAll('.main-links a');
  const forecast = document.getElementById('forecast');
  function highlight() {
    const rect = forecast.getBoundingClientRect();
    const anchor = Math.max(90, innerHeight * 0.25);
    const active = links[rect.top <= anchor && rect.bottom > anchor ? 1 : 0];
    if (active.hasAttribute('aria-current')) return;
    links.forEach(link => link.removeAttribute('aria-current'));
    active.setAttribute('aria-current', 'location');
  }
  addEventListener('scroll', highlight, {passive:true});
  addEventListener('resize', highlight);
  new ResizeObserver(highlight).observe(document.body);
  highlight();
})();
