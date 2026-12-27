if (typeof Lenis !== 'undefined' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.lenis = new Lenis({
        lerp: 0.1,
        smoothWheel: true,
        anchors: true,
        allowNestedScroll: true
    });

    function raf(time) {
        window.lenis.raf(time);
        requestAnimationFrame(raf);
    }

    requestAnimationFrame(raf);
}
