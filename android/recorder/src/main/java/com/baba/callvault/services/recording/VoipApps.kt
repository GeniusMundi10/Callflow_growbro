/*
 * Which calling apps the embedded recorder captures (GPL-3.0-or-later, see NOTICE.md at the module root).
 * Added for Salesflow: CallVault records any VoIP app; we only want WhatsApp and WhatsApp Business.
 */

package com.baba.callvault.services.recording

object VoipApps {
    /** package -> label used in the file name (no spaces, no underscores). Add a line here to support another app. */
    private val APPS = mapOf(
        "com.whatsapp" to "WhatsApp",
        "com.whatsapp.w4b" to "WhatsAppBusiness",
    )

    fun isAllowed(pkg: String?): Boolean = pkg != null && pkg in APPS

    fun fileLabel(pkg: String): String? = APPS[pkg]

    /**
     * `<timestamp>_voip-<App>_<in|out|unknown>_<number|unknown>[_<contact name>]`. Direction is not known to the
     * recorder, so it is `unknown`. A caller that is just a phone number fills the number slot; a contact name
     * goes last (Salesflow's matcher ignores it, it is kept for humans and `original_filename`).
     */
    fun fileBaseName(stamp: String, appLabel: String, caller: String?): String {
        val c = caller?.trim().orEmpty()
        val digits = c.filter { it.isDigit() }
        val isNumber = c.isNotEmpty() && digits.length in 10..15 && c.all { it.isDigit() || it in "+ -()" }
        val number = if (isNumber) digits else "unknown"
        val name = if (c.isNotEmpty() && !isNumber) "_" + c.replace(Regex("""[/\:*?"<>|_\p{Cntrl}]"""), "").trim() else ""
        return "${stamp}_voip-${appLabel}_unknown_$number$name"
    }
}
