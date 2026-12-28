#!/usr/bin/env python3
"""Regenerates the sample logs in samples/ and the embedded demo bundle in data/demo-logs.js."""
import io
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLES = os.path.join(ROOT, "samples")
os.makedirs(SAMPLES, exist_ok=True)

DATE = "01-15-2026"


def ccm(t, comp, typ, thread, file, msg, date=DATE, bias="-300"):
    return '<![LOG[%s]LOG]!><time="%s%s" date="%s" component="%s" context="" type="%d" thread="%s" file="%s">' % (
        msg, t, bias, date, comp, typ, thread, file,
    )


APP_DT = "ScopeId_7C3B1A2E-4F5D-4B9A-9A2C-3E5F6A7B8C9D/DeploymentType_1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
APP_DT_V4 = "ScopeId_7C3B1A2E-4F5D-4B9A-9A2C-3E5F6A7B8C9D/DeploymentType_1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
LITWARE_DT = "ScopeId_7C3B1A2E-4F5D-4B9A-9A2C-3E5F6A7B8C9D/DeploymentType_9f8e7d6c-5b4a-4938-8271-6f5e4d3c2b1a"
CONTOSO_NAME = "Contoso Client Agent 4.2 - MSI"
LITWARE_NAME = "Litware Sync 1.0 - MSI"
PRODUCT = "{8F3A2C1D-4B5E-4F6A-8B7C-9D0E1F2A3B4C}"
MP = "https://mp.contoso.local"

# ---------------------------------------------------------------- AppDiscovery.log
discovery = [
    ("10:14:30.118", 1, "5588", "Processing discovery request for application deployment type %s (%s, Revision: 3)." % (CONTOSO_NAME, APP_DT)),
    ("10:14:30.204", 1, "5588", "+++ Starting discovery of application deployment type %s" % CONTOSO_NAME),
    ("10:14:30.511", 1, "5588", "Loading detection method: Registry setting (64-bit)."),
    ("10:14:31.010", 1, "5588", "Found inventory: ProductCode = %s not present in registry (64-bit view)." % PRODUCT),
    ("10:14:31.012", 1, "5588", "Found inventory: ProductCode = %s not present in registry (32-bit view)." % PRODUCT),
    ("10:14:31.115", 2, "5588", "Registry detection returned no match. Treating application as not discovered."),
    ("10:14:31.116", 1, "5588", "+++ Application not discovered. [AppDT Id: %s, Revision: 3]" % APP_DT),
    ("10:14:31.120", 1, "5588", "Discovery completed in 0.918 seconds."),
    ("10:15:41.220", 1, "5588", "Processing discovery request for application deployment type %s (%s, Revision: 3)." % (CONTOSO_NAME, APP_DT)),
    ("10:15:41.301", 1, "5588", "+++ Starting discovery of application deployment type %s" % CONTOSO_NAME),
    ("10:15:41.734", 1, "5588", "Loading detection method: Registry setting (64-bit).\nRule: HKLM\\SOFTWARE\\Contoso\\ClientAgent, value DisplayVersion must exist."),
    ("10:15:41.900", 1, "5588", "Found inventory: ProductCode = %s present in registry (64-bit view)." % PRODUCT),
    ("10:15:41.902", 1, "5588", "Detection method returned: Installed = True"),
    ("10:15:41.905", 1, "5588", "+++ Application discovered. [AppDT Id: %s, Revision: 3]" % APP_DT),
    ("10:15:41.910", 1, "5588", "Discovery completed in 0.690 seconds."),
    ("10:20:54.902", 1, "3112", "Processing discovery request for application deployment type %s (%s, Revision: 4)." % (CONTOSO_NAME, APP_DT_V4)),
    ("10:20:54.930", 1, "3112", "Loading detection method: Registry setting (64-bit)."),
    ("10:20:54.955", 1, "3112", "Found inventory: ProductCode = %s present in registry (64-bit view)." % PRODUCT),
    ("10:20:54.958", 1, "3112", "+++ Application discovered. [AppDT Id: %s, Revision: 4]" % APP_DT_V4),
    ("10:21:12.300", 1, "3112", "Processing discovery request for application deployment type %s (%s, Revision: 2)." % (LITWARE_NAME, LITWARE_DT)),
    ("10:21:12.325", 1, "3112", "+++ Starting discovery of application deployment type %s" % LITWARE_NAME),
    ("10:21:13.040", 2, "3112", "Detection script exited with code 1 without writing output. Check the script and its execution policy."),
    ("10:21:13.042", 1, "3112", "+++ Application not discovered. [AppDT Id: %s, Revision: 2]" % LITWARE_DT),
    ("10:21:13.050", 1, "3112", "Discovery completed in 0.750 seconds."),
]
disc_lines = [ccm(t, "AppDiscovery", typ, th, "appdiscovery.cpp", msg) for (t, typ, th, msg) in discovery]

# ---------------------------------------------------------------- AppDiscovery.lo_ (rolled over)
old_discovery = [
    ("09:52:10.001", 1, "5588", "+++ Starting discovery of application deployment type Contoso Client Agent 4.1 - MSI (ScopeId_7C3B1A2E-4F5D-4B9A-9A2C-3E5F6A7B8C9D/DeploymentType_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d, Revision: 1)"),
    ("09:52:10.410", 1, "5588", "Loading detection method: Registry setting (64-bit)."),
    ("09:52:10.880", 1, "5588", "Found inventory: ProductCode = {1B2C3D4E-5F6A-4B7C-8D9E-0F1A2B3C4D5E} not present in registry (64-bit view)."),
    ("09:52:11.020", 2, "5588", "Failed to contact management point %s. WinHttp error 0x80072EE2 (12002). Retrying in 60 seconds." % MP),
    ("09:52:11.025", 1, "5588", "The operation timed out after 30000 ms while requesting policy assignments."),
    ("09:53:12.230", 1, "5588", "Successfully connected to management point %s." % MP),
    ("09:53:12.401", 1, "5588", "+++ Application not discovered. [AppDT Id: ScopeId_7C3B1A2E-4F5D-4B9A-9A2C-3E5F6A7B8C9D/DeploymentType_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d, Revision: 1]"),
    ("09:53:12.410", 1, "5588", "Discovery completed in 62.409 seconds."),
    ("09:58:44.018", 1, "4120", "Processing discovery request for application deployment type Contoso Client Agent 4.1 - MSI (Revision: 1)."),
    ("09:58:44.105", 1, "4120", "Loading detection method: Registry setting (64-bit)."),
    ("09:58:44.332", 1, "4120", "Found inventory: ProductCode = {1B2C3D4E-5F6A-4B7C-8D9E-0F1A2B3C4D5E} present in registry (64-bit view)."),
    ("09:58:44.335", 1, "4120", "+++ Application discovered. [AppDT Id: ScopeId_7C3B1A2E-4F5D-4B9A-9A2C-3E5F6A7B8C9D/DeploymentType_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d, Revision: 1]"),
    ("09:58:44.340", 1, "4120", "Discovery completed in 0.322 seconds."),
    ("10:02:15.700", 1, "4120", "Discovery cycle finished. Next scheduled cycle in 15 minutes."),
]
disc_old_lines = [ccm(t, "AppDiscovery", typ, th, "appdiscovery.cpp", msg) for (t, typ, th, msg) in old_discovery]

# ---------------------------------------------------------------- AppEnforce.log
CMD = '"C:\\WINDOWS\\system32\\msiexec.exe" /i "ContosoAgent.msi" /qn /norestart /l*v "C:\\Windows\\CCM\\Logs\\ContosoAgent_install.log"'
enforce = [
    ("10:15:01.112", 1, "4732", "Enforcing application deployment type %s (%s, Revision: 3)." % (CONTOSO_NAME, APP_DT)),
    ("10:15:01.145", 1, "4732", "Prepared command line: %s" % CMD),
    ("10:15:01.150", 1, "4732", "Working directory: C:\\Windows\\ccmcache\\1a"),
    ("10:15:01.160", 2, "4732", "No user is logged on. Running the installer in system context."),
    ("10:15:01.240", 1, "4732", "Executing command line: %s with system context" % CMD),
    ("10:15:02.010", 1, "4732", "Process 7124 started successfully."),
    ("10:15:38.450", 1, "4732", "Process 7124 completed with exit code 0."),
    ("10:15:38.452", 1, "4732", "Looking for exit code 0 in exit codes table..."),
    ("10:15:38.453", 1, "4732", "Matched exit code 0 to a Success entry in exit codes table."),
    ("10:15:38.512", 1, "4732", "Performing detection of app deployment type %s for system." % CONTOSO_NAME),
    ("10:15:41.930", 3, "4732", "Enforcement failed with error 0x87D00324(-2016410844)."),
    ("10:15:41.935", 3, "4732", "App enforcement failed with exit code 0x87D00324. The application was not detected after installation completed."),
    ("10:15:42.004", 1, "4732", "Retry scheduled. Next enforcement attempt in 5 minutes or on the next policy cycle."),
    ("10:20:14.020", 1, "6104", "Enforcing application deployment type %s (%s, Revision: 4)." % (CONTOSO_NAME, APP_DT_V4)),
    ("10:20:14.055", 1, "6104", "Prepared command line: %s" % CMD),
    ("10:20:14.060", 1, "6104", "Working directory: C:\\Windows\\ccmcache\\1a"),
    ("10:20:14.090", 1, "6104", "Executing command line: %s with system context" % CMD),
    ("10:20:14.870", 1, "6104", "Process 8840 started successfully."),
    ("10:20:48.300", 1, "6104", "Process 8840 completed with exit code 0."),
    ("10:20:48.302", 1, "6104", "Looking for exit code 0 in exit codes table..."),
    ("10:20:48.303", 1, "6104", "Matched exit code 0 to a Success entry in exit codes table."),
    ("10:20:51.290", 1, "6104", "Performing detection of app deployment type %s for system." % CONTOSO_NAME),
    ("10:20:54.925", 1, "6104", "+++ Application discovered. [AppDT Id: %s, Revision: 4]" % APP_DT_V4),
    ("10:20:54.928", 1, "6104", "Enforcement success for %s." % CONTOSO_NAME),
    ("10:21:30.010", 1, "2236", "Enforcing application deployment type %s (%s, Revision: 2)." % (LITWARE_NAME, LITWARE_DT)),
    ("10:21:30.050", 1, "2236", "Matching app deployment type %s with content request." % LITWARE_NAME),
    ("10:21:30.062", 3, "2236", "Failed to locate content for deployment type %s. Error 0x87D00607(-2016410105)." % LITWARE_NAME),
    ("10:21:30.066", 3, "2236", "ContentTransferManager reported error 0x80070002 (The system cannot find the file specified.)"),
    ("10:21:30.070", 3, "2236", "Enforcement failed with error 0x87D00607. Content not found on any distribution point."),
    ("10:21:30.120", 1, "2236", "Retry scheduled. Next enforcement attempt in 60 minutes."),
]
enf_lines = [ccm(t, "AppEnforce", typ, th, "appprovider.cpp", msg) for (t, typ, th, msg) in enforce]

# ---------------------------------------------------------------- ccmsetup.log (plain, MSI-ish style)
plain_lines = [
    "=== Verbose logging started: 1/15/2026  10:17:01  Build type: SHIP UNICODE 5.00.10011.00  Calling process: C:\\Windows\\CCM\\ccmsetup.exe ===",
    "MSI (c) (A4:1C) [10:17:01:100]: Resetting cached policy values",
    "MSI (c) (A4:1C) [10:17:01:101]: Machine policy value 'Debug' is 0",
    "MSI (c) (A4:1C) [10:17:01:128]: Note: 1: 2205 2:  3: 2205",
    "MSI (c) (A4:1C) [10:17:01:131]: Note: 1: 2228 2:  3: 2228 4: SELECT `Message` FROM `Error` WHERE `Error` = 1709",
    "MSI (c) (A4:1C) [10:17:01:175]: Machine policy value 'DisableRollback' is 0",
    "MSI (c) (A4:1C) [10:17:01:201]: PROPERTY CHANGE: Adding MsiLogFileLocation property. Its value is 'C:\\Windows\\CCM\\Logs\\ccmsetup.log'.",
    "MSI (c) (A4:1C) [10:17:01:240]: PROPERTY CHANGE: Adding CCMINSTALLDIR property. Its value is 'C:\\Windows\\CCM\\'.",
    "MSI (c) (A4:1C) [10:17:02:010]: Doing action: CostInitialize",
    "MSI (c) (A4:1C) [10:17:02:012]: Machine policy value 'MaxPatchCacheSize' is 10",
    "MSI (c) (A4:1C) [10:17:02:355]: Doing action: InstallValidate",
    "MSI (c) (A4:1C) [10:17:02:400]: Feature: CCMClient; Installed: Absent;   Request: Local;   Action: Local",
    "MSI (c) (A4:1C) [10:17:02:401]: Component: CCMClientFiles; Installed: Absent;   Request: Local;   Action: Local",
    "MSI (c) (A4:1C) [10:17:02:500]: PROPERTY CHANGE: Modifying ADDLOCAL value. Its current value is 'ALL'. Its new value: 'CCMClient,CCMClientFiles'.",
    "MSI (c) (A4:1C) [10:17:02:640]: Doing action: InstallFiles",
    "MSI (c) (A4:1C) [10:17:02:710]: Note: 1: 2318 2: C:\\Windows\\ccmcache\\2f\\CMClient.msi",
    "MSI (s) (B8:20) [10:17:03:040]: Creating MSIHANDLE (12) of type 790542 for thread 8864",
    "MSI (s) (B8:20) [10:17:09:211]: Executing op: FileCopy(SourceName=ccmexec.exe,SourceCabKey=ccmexec.exe,DestName=ccmexec.exe,Attributes=512,FileSize=4289536,PerTick=65536,,VerifyMedia=1,,CheckCRC=0,,,InstallMode=58982400,HashOptions=0,HashValue=...)",
    "MSI (s) (B8:20) [10:17:14:500]: File will have security applied from OpCode.",
    "MSI (s) (B8:20) [10:17:20:815]: Executing op: End(Checksum=0,ProgressTotalHDWord=0,ProgressTotalLDWord=0)",
    "MSI (s) (B8:20) [10:17:21:010]: Note: 1: 1708 ",
    "MSI (s) (B8:20) [10:17:21:014]: Product: Configuration Manager Client -- Installation failed.",
    "MSI (s) (B8:20) [10:17:21:016]: Windows Installer installed the product. Product Name: Configuration Manager Client. Product Version: 5.00.9128.1007. Product Language: 1033. Manufacturer: Microsoft Corporation. Installation success or error status: 1603.",
    "MSI (s) (B8:20) [10:17:44:512]: Product: Configuration Manager Client -- Error 1603. Fatal error during installation.",
    "MSI (s) (B8:20) [10:17:44:520]: Note: 1: 2203 2: C:\\Windows\\CCM\\Logs\\ccmsetup.log 3: -2147287038 ",
    "MSI (s) (B8:20) [10:17:44:600]: MainEngineThread is returning 1603",
    "MSI (c) (A4:1C) [10:17:44:701]: Warning: installation rollback completed, retrying with alternate cache folder.",
    "MSI (c) (A4:1C) [10:17:45:001]: Return value 3.",
    "=== Verbose logging stopped: 1/15/2026  10:17:45 ===",
]

# ---------------------------------------------------------------- sender.log (legacy "simple" format)
simple_lines = [
    "Sending message 'Cyclic Policy' to management point [MP]mp.contoso.local[/MP]...  $$<SMS_SENDER><01-15-2026 10:18:02.114+00><thread=6708 (0x1A34)>",
    "Message sent successfully to [MP]mp.contoso.local[/MP].  $$<SMS_SENDER><01-15-2026 10:18:02.648+00><thread=6708 (0x1A34)>",
    "Warning: outbound queue is 80 percent full.  $$<SMS_SENDER><01-15-2026 10:18:09.002+00><thread=6708 (0x1A34)>",
    "Received reply from management point, status 200.  $$<SMS_SENDER><01-15-2026 10:18:09.240+00><thread=6708 (0x1A34)>",
    "Error: failed to send state message after 3 attempts, HRESULT 0x80072EFD.  $$<SMS_SENDER><01-15-2026 10:19:44.900+00><thread=6708 (0x1A34)>",
    "Retrying state message in 60 seconds.  $$<SMS_SENDER><01-15-2026 10:19:44.905+00><thread=6708 (0x1A34)>",
    "State message sent successfully.  $$<SMS_SENDER><01-15-2026 10:20:46.119+00><thread=6708 (0x1A34)>",
]

files = {
    "AppDiscovery.lo_": "\r\n".join(disc_old_lines) + "\r\n",
    "AppDiscovery.log": "\r\n".join(disc_lines) + "\r\n",
    "AppEnforce.log": "\r\n".join(enf_lines) + "\r\n",
    "ccmsetup.log": "\r\n".join(plain_lines) + "\r\n",
    "sender.log": "\r\n".join(simple_lines) + "\r\n",
}
for name, text in files.items():
    with io.open(os.path.join(SAMPLES, name), "w", encoding="utf-8", newline="") as f:
        f.write(text)

demo_names = ["AppDiscovery.lo_", "AppDiscovery.log", "AppEnforce.log"]
demo = [{"name": n, "path": "samples/" + n, "text": files[n].replace("\r\n", "\n")} for n in demo_names]
bundle = "// Auto-generated by tools/make_samples.py. Embedded so the demo works without a server.\nwindow.CMT_DEMO_LOGS = " + json.dumps(demo, ensure_ascii=False) + ";\n"
with io.open(os.path.join(ROOT, "data", "demo-logs.js"), "w", encoding="utf-8", newline="\n") as f:
    f.write(bundle)

for name, text in files.items():
    print("%-22s %4d lines" % (name, text.count("\r\n")))
print("demo bundle           %5d bytes" % len(bundle.encode("utf-8")))
