// input: nums = [1,2,3,1]
// input: nums = [1,2,3,4]
// expected: true
// expected: false
class Solution {
public:
    bool containsDuplicate(vector<int>& nums) {
        unordered_set<int> seen;
        for (int x : nums) {
            if (seen.count(x)) return true;
            seen.insert(x);
        }
        return false;
    }
};
