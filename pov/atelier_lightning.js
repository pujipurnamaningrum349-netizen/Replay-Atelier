;(function atelierLightning() {
    var interval = 9;
    function flash() {
        var hud = findHudRoot();
        if (hud && hud.IsValid()) {
            var light = hud.FindChild("AtelierLightning");
            if (!light) {
                light = $.CreatePanel("Panel", hud, "AtelierLightning");
                light.hittest = false;
                light.hittestchildren = false;
                light.style.width = "100%";
                light.style.height = "100%";
                light.style.zIndex = "100";
                light.style.backgroundColor = "gradient(linear, 86% 0%, 28% 100%, from(#d5e8ff), color-stop(0.46, #748cb357), to(#617a9b00))";
                light.style.transitionProperty = "opacity";
                light.style.transitionDuration = "0.35s";
                light.style.opacity = "0";
                $.Msg("[Replay Atelier] Lightning layer ready");
            }
            light.style.opacity = "0.26";
            $.Schedule(0.21, function () {
                if (light.IsValid()) light.style.opacity = "0";
            });
            interval = 12 + Math.random() * 8;
        } else {
            interval = 1;
        }
        $.Schedule(interval, flash);
    }
    $.Schedule(interval, flash);
})();
