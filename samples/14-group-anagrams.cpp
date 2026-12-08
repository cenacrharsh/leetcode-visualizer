// input: strs = ["eat","tea","tan","ate","nat","bat"]
// expected: [["bat"],["eat","tea","ate"],["tan","nat"]]
class Solution {
public:
    vector<vector<string>> groupAnagrams(vector<string>& strs) {
        map<string, vector<string>> groups;  // sorted letters -> words
        for (string& w : strs) {
            string key = w;
            sort(key.begin(), key.end());
            groups[key].push_back(w);
        }
        vector<vector<string>> out;
        for (auto& [key, words] : groups) out.push_back(words);
        return out;
    }
};
