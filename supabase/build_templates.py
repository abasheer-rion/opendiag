"""Writes templates/*.html from one layout, so the four emails cannot drift apart."""
import pathlib

FONT = "font-family:-apple-system,Segoe UI,Roboto,sans-serif"

PAGE = """<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{title}</title>
<style>
:root{{color-scheme:light dark}}
@media (prefers-color-scheme:dark){{
.bg{{background:#0e1016!important}}
.card{{background:#171a22!important;border-color:#2a2f3b!important}}
.ink{{color:#e8eaf0!important}}
.text{{color:#b7bccb!important}}
.small{{color:#9aa0b2!important}}
.line{{border-color:#2a2f3b!important}}
.soft{{background:#10131a!important}}
.btn{{background:#5b8cff!important;color:#0b0d12!important}}
a.link{{color:#8fb0ff!important}}
}}
</style></head>
<body class="bg" style="margin:0;padding:0;background:#f3f4f6;{font}">
<div style="display:none;max-height:0;overflow:hidden">{preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:#f3f4f6"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="max-width:560px;background:#ffffff;border:1px solid #e3e6eb;border-radius:16px;text-align:left">
<tr><td class="line" style="padding:24px 32px;border-bottom:1px solid #e3e6eb">
<p class="ink" style="margin:0;font-size:18px;font-weight:700;color:#11141a"><span style="display:inline-block;width:14px;height:14px;border-radius:4px;background:#5b8cff;margin-right:8px"></span>OpenDiag</p>
<p class="small" style="margin:6px 0 0;font-size:13px;line-height:1.5;color:#5d6677">Open-source car diagnostics and coding &middot; {context}</p>
</td></tr>
<tr><td style="padding:32px">
<h1 class="ink" style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#11141a">{title}</h1>
<p class="text" style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#3d4453">{why}</p>
<p style="margin:0 0 24px"><a class="btn" href="{{{{ .SiteURL }}}}?token_hash={{{{ .TokenHash }}}}&type={kind}" style="display:inline-block;background:#2f5fd8;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:14px 28px;border-radius:999px">{button}</a></p>
{code}<p class="small" style="margin:0 0 24px;font-size:13px;line-height:1.6;color:#5d6677">The {what} once and {end} after 60 minutes.</p>
<div class="line" style="border-top:1px solid #e3e6eb;padding-top:24px">
<p class="ink" style="margin:0 0 8px;font-size:15px;font-weight:600;color:#11141a">{next_title}</p>
<ol class="text" style="margin:0 0 24px;padding-left:20px;font-size:14px;line-height:1.7;color:#3d4453">{steps}</ol>
<div class="soft" style="background:#f7f8fa;border-radius:12px;padding:16px">
<p class="ink" style="margin:0 0 4px;font-size:14px;font-weight:600;color:#11141a">Not you?</p>
<p class="text" style="margin:0;font-size:13px;line-height:1.6;color:#3d4453">{not_you} We will never ask you to send us your password or a code.</p>
</div></div>
</td></tr>
<tr><td class="line" style="padding:20px 32px;border-top:1px solid #e3e6eb">
<p class="small" style="margin:0 0 6px;font-size:12px;line-height:1.6;color:#5d6677">Sent to {to} by OpenDiag at <a class="link" href="{{{{ .SiteURL }}}}" style="color:#2f5fd8">{{{{ .SiteURL }}}}</a></p>
<p class="small" style="margin:0;font-size:12px;line-height:1.6;color:#5d6677"><a class="link" href="{{{{ .SiteURL }}}}../privacy/" style="color:#2f5fd8">Privacy</a> &middot; <a class="link" href="{{{{ .SiteURL }}}}../terms/" style="color:#2f5fd8">Terms</a> &middot; <a class="link" href="https://github.com/abasheer-rion/opendiag/issues" style="color:#2f5fd8">Help</a></p>
</td></tr></table>
</td></tr></table>
</body></html>
"""

CODE = """<p class="small" style="margin:0 0 8px;font-size:13px;color:#5d6677">Or type this code on the screen where you started:</p>
<p class="ink" style="margin:0 0 16px;font-size:30px;letter-spacing:8px;font-weight:700;color:#11141a">{{ .Token }}</p>
"""

def steps(*items):
    return "".join(f"<li>{i}</li>" for i in items)

MAILS = {
    "confirmation": dict(kind="email", title="Confirm your email", context="New account", button="Confirm email", code=True, to="{{ .Email }}",
        preheader="Finish creating your OpenDiag account.",
        why="You are getting this because <strong>{{ .Email }}</strong> was used to create an OpenDiag account. Confirm that the address is yours to finish.",
        next_title="What happens next", steps=steps("Confirm your address with the button or the code.", "Connect your car with an OBD adapter.", "Register it to your account, so it is there on your other devices."),
        not_you="If you did not create an account, ignore this email. The account cannot be used until the address is confirmed."),
    "magic_link": dict(kind="email", title="Log in to OpenDiag", context="Log-in request", button="Log in", code=True, to="{{ .Email }}",
        preheader="Your OpenDiag log-in link and code.",
        why="You are getting this because someone asked for a log-in link for the OpenDiag account at <strong>{{ .Email }}</strong>.",
        next_title="Logging in", steps=steps("Use the button, or type the code where you asked for it.", "Check the screen shows your own address before you carry on."),
        not_you="If you did not ask to log in, ignore this email. Nobody gets in without this link or code."),
    "recovery": dict(kind="recovery", title="Reset your password", context="Password reset", button="Reset password", code=True, to="{{ .Email }}",
        preheader="Choose a new OpenDiag password.",
        why="You are getting this because someone asked to reset the password of the OpenDiag account at <strong>{{ .Email }}</strong>.",
        next_title="Choosing a new password", steps=steps("Use the button, or type the code where you asked for it.", "Pick at least 10 characters, with a letter and a number.", "Save it in your password manager."),
        not_you="If you did not ask for this, ignore this email. Your password stays as it is."),
    "email_change": dict(kind="email_change", title="Confirm your new email", context="Email change", button="Confirm change", code=False, to="you",
        preheader="Confirm the change of email on your OpenDiag account.",
        why="You are getting this because someone asked to change the email on an OpenDiag account from <strong>{{ .Email }}</strong> to <strong>{{ .NewEmail }}</strong>.",
        next_title="Finishing the change", steps=steps("Open the link sent to your old address.", "Open the link sent to your new address.", "From then on, log in with the new one."),
        not_you="If you did not ask for this, do not use the button, and change your password."),
}

if __name__ == "__main__":
    out = pathlib.Path(__file__).with_name("templates")
    for name, m in MAILS.items():
        code = m.pop("code")
        (out / f"{name}.html").write_text(PAGE.format(font=FONT, code=CODE if code else "", what="button and code work" if code else "button works", end="expire" if code else "expires", **m))
