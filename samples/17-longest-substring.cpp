// input: s = "abcabcbb"
// input: s = "bbbbb"
// input: s = "pwwkew"
// input: s = ""
// expected: 3
// expected: 1
// expected: 3
// expected: 0
class Solution {
public:
    int lengthOfLongestSubstring(string s) {
        unordered_set<char> window;
        int l = 0, best = 0;
        for (int r = 0; r < s.size(); r++) {
            while (window.count(s[r])) {
                window.erase(s[l]);
                l++;
            }
            window.insert(s[r]);
            best = max(best, r - l + 1);
        }
        return best;
    }
};
