/* Zaman çizelgesi betiği — kaynaktan aynen */
(function(){
  /* zaman çizelgesi */
  var bolum = document.getElementById('zaman'), sah = [].slice.call(document.querySelectorAll('.sahne')),
      dg = [].slice.call(document.querySelectorAll('.dg')), kum = document.getElementById('kum'), dol = document.getElementById('dol'), aktif = 0;
  function sabitMi(){ return getComputedStyle(document.querySelector('.sabit')).position === 'sticky'; }
  function goster(i){
    aktif = i;
    sah.forEach(function(s,j){ s.classList.toggle('on', j===i); });
    dg.forEach(function(d,j){ d.classList.toggle('on', j===i); d.classList.toggle('gec', j<i); });
    kum.textContent = sah[i].dataset.kum;
    document.getElementById('birim').textContent = sah[i].dataset.birim;
    document.getElementById('etiket').textContent = sah[i].dataset.etiket;
    dol.style.width = dg[i].style.left;
  }
  function kaydir(){
    if(!sabitMi()) return;
    var ust = bolum.getBoundingClientRect().top, h = innerHeight;
    var i = Math.max(0, Math.min(sah.length-1, Math.floor((-ust + h*.35) / h)));
    if(i !== aktif) goster(i);
  }
  addEventListener('scroll',kaydir,{passive:true});
  addEventListener('resize',kaydir);
  dg.forEach(function(d,i){ d.addEventListener('click',function(){
    window.scrollTo({top: bolum.offsetTop + i*innerHeight, behavior:'smooth'});
  }); });
  goster(0); kaydir();
})();
