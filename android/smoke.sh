set -eu
adb install TaiwanSST.apk
adb shell am start -W -n tw.sst.dashboard/.MainActivity
sleep 5
adb shell pidof tw.sst.dashboard
adb shell uiautomator dump /sdcard/layout.xml
adb shell cat /sdcard/layout.xml > /tmp/ui.xml
read -r x y < <(python3 - <<'PY'
import re,xml.etree.ElementTree as ET
button=next(e for e in ET.parse('/tmp/ui.xml').iter('node') if e.get('text')=='七日預報' and e.get('class')=='android.widget.Button')
l,t,r,b=map(int,re.findall(r'\d+',button.get('bounds')))
print((l+r)//2,(t+b)//2)
PY
)
adb shell input tap "$x" "$y"
sleep 6
adb shell uiautomator dump /sdcard/layout.xml
adb shell cat /sdcard/layout.xml | grep -q '模式預報'
adb shell input keyevent BACK
sleep 1
adb shell pidof tw.sst.dashboard
