#!/bin/bash
# s257 fallback "gradlew": uses the GitHub runner's built-in Gradle with JDK 17,
# so even the old GitHub template workflow (JDK 11 + chmod +x gradlew) builds this project.
if [ -n "$JAVA_HOME_17_X64" ]; then
  export JAVA_HOME="$JAVA_HOME_17_X64"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
case "$1" in
  ""|build|assemble) set -- assembleDebug --no-daemon --stacktrace ;;
esac
exec gradle "$@"
