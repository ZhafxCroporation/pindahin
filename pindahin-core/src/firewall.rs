use std::process::Command;

pub fn build_private_firewall_command(port: u16) -> String {
    let rule_name = format!("Pindahin Port {port}");
    format!(
        "netsh advfirewall firewall add rule name=\"{rule_name}\" dir=in action=allow protocol=TCP localport={port} profile=private"
    )
}

pub fn add_private_firewall_rule(port: u16) -> Result<String, String> {
    let rule_name = format!("Pindahin Port {port}");
    let port_str = port.to_string();

    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("netsh")
            .args([
                "advfirewall",
                "firewall",
                "delete",
                "rule",
                &format!("name={rule_name}"),
            ])
            .output();

        let output = Command::new("netsh")
            .args([
                "advfirewall",
                "firewall",
                "add",
                "rule",
                &format!("name={rule_name}"),
                "dir=in",
                "action=allow",
                "protocol=TCP",
                &format!("localport={port_str}"),
                "profile=private",
            ])
            .output()
            .map_err(|e| format!("Gagal menjalankan netsh: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            return Err(format!(
                "Gagal menambahkan aturan Windows Firewall (coba jalankan sebagai Administrator): {stdout} {stderr}"
            ));
        }

        return Ok(build_private_firewall_command(port));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (Command::new("netsh"), rule_name);
        Err(format!(
            "Windows Firewall netsh hanya berjalan di Windows (port {port_str})."
        ))
    }
}
