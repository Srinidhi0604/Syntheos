document.getElementById('printButton').addEventListener('click', () => window.print());
if (new URLSearchParams(location.search).has('print')) window.addEventListener('load', () => window.print());
